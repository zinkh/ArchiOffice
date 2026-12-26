import type { AgentContext } from '../types.js';
import { AGENT_RESOURCES } from '../types.js';
// Pinned to the 1.x line deliberately: pdf-parse@2 depends on @napi-rs/canvas
// (a Rust native binary, for its screenshot/image-rendering features, which
// this file never uses) — that native module's runtime needs system
// libraries (font rendering, etc.) that a minimal server image (this repo's
// Dockerfile is node:22-slim) doesn't ship, so simply reading a PDF crashed
// the whole Node process, not something a try/catch here can guard against.
// 1.x is a pure-JS text-only extractor with zero native dependencies.
import pdfParse from 'pdf-parse';
import mammoth from 'mammoth';
import { parseWithActiveEngine } from './documentParser.js';
import { ocrDocument, isOcrCandidate, OCR_IMAGE_EXTENSIONS, rasterizeFirstPages, partialScanNote, visionMimeType, ocrMaxPages, OCR_MIN_TEXT_CHARS } from './ocr.js';
import { readExternalFile } from './externalFiles.js';
import { isSpreadsheetName, spreadsheetToText } from './spreadsheetText.js';
import { findScannedPages, scannedPagesNote } from './scannedPages.js';

const MAX_DOC_BYTES = 80_000; // ~80KB per document injected into context

// A slow Storage download or a large PDF/DOCX parse must never stall the
// whole chat turn — before real content extraction existed here, this phase
// was a handful of near-instant Supabase table queries, well inside the
// client's 90s and the server's 55s (routes.ts) chat timeouts. Actual file
// I/O + parsing can legitimately take longer, so each document gets its own
// bounded budget and is skipped (like an unreadable document already is) if
// it blows past it, rather than eating into the single Gemini call's own
// timeout budget and surfacing as an opaque "Le service met trop de temps
// à répondre" with no attached document ever having been the actual cause.
const DOC_EXTRACTION_TIMEOUT_MS = 10_000;

// L'OCR (ocr.ts) rend chaque page en image puis la reconnaît : c'est
// nettement plus lent qu'une lecture de couche texte, et le budget ci-dessus
// le rejetterait systématiquement. Les documents qui en ont besoin ont donc
// leur propre enveloppe, appliquée à ce seul chemin.
const OCR_EXTRACTION_TIMEOUT_MS = 60_000;

// Un PDF ou une image PEUT demander un OCR ; on ne le sait qu'après avoir
// tenté l'extraction, donc l'enveloppe de temps est choisie d'après le nom
// avant de commencer.
function isOcrLikely(fileName: string): boolean {
  const lower = String(fileName || '').toLowerCase();
  return lower.endsWith('.pdf') || OCR_IMAGE_EXTENSIONS.some(ext => lower.endsWith(ext));
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error('document extraction timed out')), ms)),
  ]);
}

// Parses the bucket + object path back out of a stored getPublicUrl()-shaped
// string (…/storage/v1/object/public/<bucket>/<path>) — duplicated in miniature
// from server/storagePaths.ts's parseStorageRef() rather than imported, since
// this package is a self-contained proprietary module (see its package.json)
// and shouldn't reach into the root app's server/ directory.
function parseStorageRef(fileUrl: string): { bucket: string; path: string } | null {
  const marker = '/object/public/';
  const idx = fileUrl.indexOf(marker);
  if (idx === -1) return null;
  const rest = fileUrl.slice(idx + marker.length);
  const slash = rest.indexOf('/');
  if (slash === -1) return null;
  const bucket = rest.slice(0, slash);
  const path = decodeURIComponent(rest.slice(slash + 1));
  return bucket && path ? { bucket, path } : null;
}

// Reads a document's bytes for content extraction. Our own storage buckets
// are private, so this goes through the service-role Storage client (which
// bypasses that privacy, like a table query bypasses RLS) rather than a
// plain fetch() against the stored reference URL, which would 401/403.
// Falls back to a direct fetch for anything that isn't one of our own
// storage refs (e.g. a document imported from an external link).
export async function readStorageObject(supabaseAdmin: any, tenantId: string, fileUrl: string): Promise<{ buffer: Buffer; contentType: string } | null> {
  // Un fichier hébergé sur l'espace de stockage du cabinet (Google Drive,
  // Dropbox, Nextcloud, kDrive) n'est joignable ni par Storage ni par un fetch
  // direct : seul l'hôte sait construire l'adaptateur. Sans ce passage, les
  // agents cesseraient de lire les pièces jointes récentes en rapportant
  // simplement que le document est vide.
  const external = await readExternalFile(tenantId, fileUrl || '');
  if (external) return external;

  const ref = parseStorageRef(fileUrl || '');
  if (ref) {
    const { data, error } = await supabaseAdmin.storage.from(ref.bucket).download(ref.path);
    if (error || !data) return null;
    const arrayBuffer = await data.arrayBuffer();
    return { buffer: Buffer.from(arrayBuffer), contentType: data.type || '' };
  }
  try {
    const res = await fetch(fileUrl);
    if (!res.ok) return null;
    const arrayBuffer = await res.arrayBuffer();
    return { buffer: Buffer.from(arrayBuffer), contentType: res.headers.get('content-type') ?? '' };
  } catch {
    return null;
  }
}

// firm_knowledge is auto-injected on every message (unlike user-attached
// documents), and the tenant is billed per token for it — keep these caps
// tight relative to MAX_DOC_BYTES above.
const MIN_PHASE_SAMPLE = 2; // don't show a phase average derived from a single transition
const MAX_PRICE_CATALOG_ROWS = 40;
const MAX_COST_HISTORY_ROWS = 30;
const MAX_CCTP_EXCERPTS = 5;
const MAX_CCTP_EXCERPT_CHARS = 2000;

// La bibliothèque de connaissances d'un agent (réglementation, DTU, notices)
// est, comme firm_knowledge, auto-injectée à chaque tour et facturée au
// jeton — mêmes plafonds d'ordre de grandeur que les extraits de CCTP
// ci-dessus, volontairement serrés : ce n'est pas un canal de recherche dans
// un gros document, mais l'injection directe de quelques pièces courtes
// choisies par l'architecte (voir CLAUDE.md, "Bibliothèque de connaissances
// des agents").
const MAX_KNOWLEDGE_DOCS = 10;
const MAX_KNOWLEDGE_DOC_CHARS = 6000;
const KNOWLEDGE_EXTRACTION_TIMEOUT_MS = 10_000;

// Mémoire d'apprentissage (agent_learning_suggestions approuvées) : du texte
// court déjà en base, pas un document à extraire — plafonds bien plus serrés
// que la bibliothèque de connaissances, qui porte des pièces entières.
const MAX_LEARNING_NOTES = 15;
const MAX_LEARNING_NOTE_CHARS = 1000;

function daysBetween(start: string, end: string): number | null {
  const s = new Date(start).getTime();
  const e = new Date(end).getTime();
  if (isNaN(s) || isNaN(e) || e <= s) return null;
  return Math.round((e - s) / 86_400_000);
}

function average(nums: number[]): number {
  return Math.round(nums.reduce((a, b) => a + b, 0) / nums.length);
}

function summarizePhaseBenchmarks(rows: { phase: string; entered_at: string; exited_at: string }[]) {
  const byPhase = new Map<string, number[]>();
  for (const r of rows) {
    const days = daysBetween(r.entered_at, r.exited_at);
    if (days === null) continue;
    const list = byPhase.get(r.phase);
    if (list) list.push(days); else byPhase.set(r.phase, [days]);
  }
  return [...byPhase.entries()]
    .filter(([, days]) => days.length >= MIN_PHASE_SAMPLE)
    .map(([phase, days]) => ({ phase, avgDurationDays: average(days), sampleSize: days.length }))
    .sort((a, b) => b.sampleSize - a.sampleSize);
}

function summarizeCostHistory(rows: { designation: string; unite: string; prix_unitaire_ht: number }[]) {
  const byItem = new Map<string, { unite: string; prices: number[] }>();
  for (const r of rows) {
    if (!r.designation || r.prix_unitaire_ht == null) continue;
    const key = `${r.designation}|${r.unite}`;
    const entry = byItem.get(key);
    if (entry) entry.prices.push(r.prix_unitaire_ht);
    else byItem.set(key, { unite: r.unite, prices: [r.prix_unitaire_ht] });
  }
  return [...byItem.entries()]
    .map(([key, { unite, prices }]) => ({
      designation: key.split('|')[0],
      unite,
      avgPrixUnitaireHt: average(prices),
      occurrences: prices.length,
    }))
    .sort((a, b) => b.occurrences - a.occurrences)
    .slice(0, MAX_COST_HISTORY_ROWS);
}

// Le CCTP n'est plus un document séparé (voir server/routes/dpgf.ts) : son
// texte technique vit dans les champs `cctpDescription` portés par les lots,
// chapitres et lignes du même arbre que le DPGF (src/components/pro/CCTPEditor.tsx).
// Cette fonction rejoue donc, en miniature, la même marche que
// projectDocTools.ts's summarizeCctp() pour en tirer un extrait par projet,
// au lieu de lire l'ancienne table `specifications` — vidée de tout contenu
// CCTP depuis que /specifications est devenue la bibliothèque d'ouvrages.
function collectCctpText(lignes: any[]): string[] {
  const out: string[] = [];
  for (const l of lignes ?? []) {
    if (l?.cctpDescription) out.push(String(l.cctpDescription));
    if (Array.isArray(l?.children)) out.push(...collectCctpText(l.children));
  }
  return out;
}

function extractCctpExcerpt(dpgf: any): string | null {
  const parts: string[] = [];
  for (const lot of dpgf?.lots ?? []) {
    if (lot?.cctpDescription) parts.push(String(lot.cctpDescription));
    for (const chap of lot?.chapitres ?? []) {
      if (chap?.cctpDescription) parts.push(String(chap.cctpDescription));
      parts.push(...collectCctpText(chap?.lignes ?? []));
    }
  }
  const text = parts.filter(Boolean).join('\n');
  return text.trim().length > 0 ? text : null;
}

function summarizeCctpExcerpts(rows: { data: string | any }[]): { title: string; excerpt: string }[] {
  const excerpts: { title: string; excerpt: string }[] = [];
  for (const row of rows) {
    if (excerpts.length >= MAX_CCTP_EXCERPTS) break;
    const dpgf = typeof row.data === 'string' ? JSON.parse(row.data) : row.data;
    const text = extractCctpExcerpt(dpgf);
    if (!text) continue;
    excerpts.push({ title: dpgf?.titre || 'CCTP sans titre', excerpt: text.slice(0, MAX_CCTP_EXCERPT_CHARS) });
  }
  return excerpts;
}

// Extraction texte-seul (pas de vision) pour un document de la bibliothèque
// de connaissances d'un agent : une réglementation ou un DTU est un texte,
// jamais une photo à lire pixel par pixel comme une pièce jointe de message
// (voir la note sur ctx.documentImages plus bas) — pas de branche vision ici,
// volontairement, pour rester le sous-ensemble strictement nécessaire plutôt
// que de dupliquer toute la marche à suivre de la boucle contentFetches
// ci-dessous (redirection PDF scanné vers rasterizePdf comprise).
export async function extractKnowledgeDocText(
  supabaseAdmin: any,
  tenantId: string,
  doc: { name: string; file_url: string },
  // Faux pour la bibliothèque d'un agent, relue à CHAQUE tour de chaque
  // conversation : Nomic se paie à la page, et le même DTU refacturé à chaque
  // message n'apporterait rien qu'une lecture locale n'ait déjà donné.
  // Vrai pour une lecture ponctuelle (analyse du DCE, génération du CCTP).
  allowNomic: boolean = true,
  // Optional physical page references, only for PDFs with a local text layer.
  pdfPages?: Map<number, string>,
): Promise<string | null> {
  const fetched = await readStorageObject(supabaseAdmin, tenantId, doc.file_url);
  if (!fetched) return null;
  const { buffer, contentType } = fetched;
  const lowerName = String(doc.name || '').toLowerCase();

  // Nomic Parse quand il est le moteur choisi dans /admin (plans et pièces du
  // DCE surtout, voir documentParser.ts) ; null = moteur local ci-dessous.
  const nomicText = allowNomic ? await parseWithActiveEngine(lowerName, buffer) : null;
  if (nomicText) return nomicText;

  let text: string | null = null;
  if (lowerName.endsWith('.pdf')) {
    // PDF.js expects Uint8Array.slice() to copy its input. Buffer.slice() shares memory.
    const input = pdfPages ? new Uint8Array(buffer) : buffer;
    text = (await pdfParse(input, pdfPages ? {
      pagerender: async (page: any) => {
        const { items } = await page.getTextContent();
        let line: number | undefined;
        let content = '';
        for (const item of items) {
          const y = item.transform[5];
          if (line !== undefined && y !== line) content += '\n';
          content += item.str;
          line = y;
        }
        if (Number.isInteger(page.pageNumber) && page.pageNumber > 0) pdfPages.set(page.pageNumber, content);
        return content;
      },
    } : undefined)).text;
  } else if (lowerName.endsWith('.docx')) {
    text = (await mammoth.extractRawText({ buffer })).value;
  } else if (contentType.includes('text') || contentType.includes('json') || contentType.includes('csv') || contentType.includes('xml')) {
    text = buffer.toString('utf8');
  }

  if (isOcrCandidate(lowerName, text)) {
    const ocr = await ocrDocument(lowerName, buffer).catch(() => null);
    if (ocr?.text?.trim()) {
      pdfPages?.clear();
      text = ocr.text;
    }
  }

  if (lowerName.endsWith('.pdf') && !isOcrCandidate(lowerName, text)) {
    text = scannedPagesNote(await findScannedPages(buffer)) + text;
  }

  return text && text.trim() ? text : null;
}

export async function buildAgentContext(
  supabaseAdmin: any,
  tenantId: string,
  userId: string,
  currentAgentId: string,
  scopes: string[],
  attachedDocumentIds: string[] = [],
  // Décide, pour les pièces attachées à CE message, si une photo ou un PDF
  // scanné part comme image (vision native) ou comme texte OCR — voir
  // LlmProvider.supportsVision et LlmImage dans llm/types.ts. Faux par
  // défaut : un appelant qui ne le passe pas (les tests existants, avant
  // cette capacité) garde le comportement OCR d'origine plutôt que de
  // planter sur un paramètre manquant.
  supportsVision: boolean = false,
  // capabilitiesFromAgent(agent).knowledge — indépendant de context_scopes,
  // comme docsRead/docsWrite (voir AgentCapabilities.knowledge dans types.ts).
  knowledgeEnabled: boolean = false,
  // capabilitiesFromAgent(agent).learning — même indépendance de context_scopes.
  learningEnabled: boolean = false,
  // LlmProvider.maxImages : nombre d'images qu'une requête peut porter (Mistral :
  // 8). Une pièce qui ne tient plus dans ce budget retombe sur le texte OCR au
  // lieu de faire refuser toute la requête. Sans limite par défaut.
  maxImages: number = Number.POSITIVE_INFINITY,
  // Documents autorisés à partir en vision. null = tous. Avec un fournisseur
  // limité en images, routes.ts ne passe que les documents du message courant :
  // ceux des tours précédents, qui restent attachés à la conversation, ne
  // repartent pas en images à chaque message.
  visionDocumentIds: string[] | null = null
): Promise<AgentContext> {
  const [tenantRes, profileRes] = await Promise.all([
    supabaseAdmin.from('tenants').select('name').eq('id', tenantId).single(),
    supabaseAdmin.from('profiles').select('name').eq('id', userId).single(),
  ]);

  const ctx: AgentContext = {
    tenantName: tenantRes.data?.name ?? 'Cabinet',
    currentDate: new Date().toLocaleDateString('fr-FR', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }),
    currentUserName: profileRes.data?.name ?? 'Utilisateur',
    projects: [],
    contacts: [],
    upcomingMeetings: [],
    recentDocuments: [],
    tasks: [],
    documentContents: [],
    documentImages: [],
    colleagues: [],
    teamMembers: [],
    firmKnowledge: { phaseBenchmarks: [], priceCatalog: [], projectCostHistory: [], cctpExcerpts: [] },
    knowledgeDocuments: [],
    learningNotes: [],
  };

  const fetches: Promise<void>[] = [];

  // Toujours peuplé, sans condition de context_scopes (voir AgentContext.colleagues) :
  // c'est ce qui permet à un agent de rediriger une demande hors de son
  // ressort vers le bon collègue plutôt que de l'improviser avec le mauvais
  // outil.
  fetches.push(
    supabaseAdmin.from('agents').select('id, name, role_title, action_scopes')
      .eq('tenant_id', tenantId).eq('is_active', true).neq('id', currentAgentId)
      .then((r: any) => {
        if (r.error) { console.warn('[agent context] colleagues fetch failed:', r.error.message); return; }
        ctx.colleagues = ((r.data || []) as any[]).map(a => ({
          id: a.id,
          name: a.name,
          roleTitle: a.role_title,
          resourceLabels: ((a.action_scopes || []) as string[])
            .map(key => AGENT_RESOURCES.find(res => res.key === key)?.label)
            .filter((label): label is string => !!label),
        }));
      })
  );

  // Même principe que colleagues : toujours peuplé, pour que
  // publier_flux_activite mentionne un nom qui correspond réellement à
  // profiles.name (seule forme que la mention reconnaît, voir
  // activityFeed.ts) plutôt qu'un nom deviné.
  fetches.push(
    supabaseAdmin.from('profiles').select('id, name')
      .eq('tenant_id', tenantId)
      .then((r: any) => {
        if (r.error) { console.warn('[agent context] team members fetch failed:', r.error.message); return; }
        ctx.teamMembers = ((r.data || []) as any[])
          .filter(p => p.name)
          .map(p => ({ id: p.id, name: p.name }));
      })
  );

  if (scopes.includes('projects')) {
    fetches.push(
      supabaseAdmin.from('projects').select('id, name, status, client, start_date, end_date')
        .eq('tenant_id', tenantId).neq('status', 'Completed')
        .order('updated_at', { ascending: false }).limit(30)
        .then((r: any) => {
          if (r.error) console.warn('[agent context] projects fetch failed:', r.error.message);
          ctx.projects = r.data || [];
        })
    );
  }
  if (scopes.includes('contacts')) {
    fetches.push(
      supabaseAdmin.from('contacts').select('id, first_name, last_name, company_name, email')
        .eq('tenant_id', tenantId).limit(50)
        .then((r: any) => {
          if (r.error) console.warn('[agent context] contacts fetch failed:', r.error.message);
          ctx.contacts = r.data || [];
        })
    );
  }
  if (scopes.includes('meetings')) {
    fetches.push(
      supabaseAdmin.from('meetings').select('id, title, date, project_id')
        .eq('tenant_id', tenantId).gte('date', new Date().toISOString())
        .order('date', { ascending: true }).limit(10)
        .then((r: any) => {
          if (r.error) console.warn('[agent context] meetings fetch failed:', r.error.message);
          ctx.upcomingMeetings = r.data || [];
        })
    );
  }
  if (scopes.includes('documents')) {
    fetches.push(
      supabaseAdmin.from('documents').select('id, name, project_id, phase, uploaded_at, file_url')
        .eq('tenant_id', tenantId).neq('resource_type', 'stagiaires').order('uploaded_at', { ascending: false }).limit(15)
        .then((r: any) => {
          if (r.error) console.warn('[agent context] documents fetch failed:', r.error.message);
          ctx.recentDocuments = r.data || [];
        })
    );
  }
  if (scopes.includes('tasks')) {
    fetches.push(
      supabaseAdmin.from('tasks').select('id, title, status, priority, assignee_id, due_date, end_date, project_id')
        .eq('tenant_id', tenantId).neq('status', 'done')
        .order('due_date', { ascending: true }).limit(20)
        .then((r: any) => {
          if (r.error) console.warn('[agent context] tasks fetch failed:', r.error.message);
          ctx.tasks = r.data || [];
        })
    );
  }

  if (scopes.includes('firm_knowledge')) {
    fetches.push(
      supabaseAdmin.from('project_phase_history').select('phase, entered_at, exited_at')
        .eq('tenant_id', tenantId).not('exited_at', 'is', null)
        .then((r: any) => {
          if (r.error) { console.warn('[agent context] firm_knowledge phase history fetch failed:', r.error.message); return; }
          ctx.firmKnowledge.phaseBenchmarks = summarizePhaseBenchmarks(r.data || []);
        })
    );
    fetches.push(
      supabaseAdmin.from('articles_type').select('designation, unite, prix_unitaire, categorie')
        .eq('tenant_id', tenantId).not('prix_unitaire', 'is', null)
        .order('categorie', { ascending: true }).order('designation', { ascending: true })
        .limit(MAX_PRICE_CATALOG_ROWS)
        .then((r: any) => {
          if (r.error) { console.warn('[agent context] firm_knowledge articles_type fetch failed:', r.error.message); return; }
          ctx.firmKnowledge.priceCatalog = r.data || [];
        })
    );
    fetches.push(
      supabaseAdmin.from('dpgf_items').select('designation, unite, prix_unitaire_ht')
        .eq('tenant_id', tenantId).limit(500)
        .then((r: any) => {
          if (r.error) { console.warn('[agent context] firm_knowledge dpgf_items fetch failed:', r.error.message); return; }
          ctx.firmKnowledge.projectCostHistory = summarizeCostHistory(r.data || []);
        })
    );
    fetches.push(
      // Un peu plus de lignes que MAX_CCTP_EXCERPTS : `dpgfs` n'a pas de
      // colonne de dernière mise à jour à trier dessus (voir schema.sql), et
      // toutes les lignes n'ont pas forcément de texte CCTP renseigné — la
      // marge donne à summarizeCctpExcerpts de quoi en trouver malgré tout.
      supabaseAdmin.from('dpgfs').select('data')
        .eq('tenant_id', tenantId)
        .limit(MAX_CCTP_EXCERPTS * 10)
        .then((r: any) => {
          if (r.error) { console.warn('[agent context] firm_knowledge dpgfs (cctp) fetch failed:', r.error.message); return; }
          ctx.firmKnowledge.cctpExcerpts = summarizeCctpExcerpts((r.data || []) as any[]);
        })
    );
  }
  // Mémoire d'apprentissage — corrections, notes, améliorations et notes de
  // bibliothèque déjà APPROUVÉES par l'architecte (agent_learning_suggestions),
  // jamais une proposition encore 'pending' ni une 'missing_capability'.
  // Toujours peuplée quand learningEnabled, comme knowledgeDocuments : c'est ce
  // qui referme la boucle une fois la proposition validée.
  if (learningEnabled) {
    fetches.push(
      supabaseAdmin.from('agent_learning_suggestions')
        .select('kind, title, content')
        .eq('tenant_id', tenantId).eq('agent_id', currentAgentId).eq('status', 'approved')
        .in('kind', ['correction', 'note', 'improvement', 'knowledge_note'])
        .order('created_at', { ascending: false })
        .limit(MAX_LEARNING_NOTES)
        .then((r: any) => {
          if (r.error) { console.warn('[agent context] learning notes fetch failed:', r.error.message); return; }
          ctx.learningNotes = ((r.data || []) as any[]).map(row => ({
            kind: row.kind, title: row.title, content: String(row.content || '').slice(0, MAX_LEARNING_NOTE_CHARS),
          }));
        })
    );
  }

  // Fetch specific documents attached to this message (overrides scope-based recentDocuments)
  if (attachedDocumentIds.length > 0) {
    fetches.push(
      supabaseAdmin.from('documents').select('id, name, project_id, phase, uploaded_at, file_url')
        .eq('tenant_id', tenantId).neq('resource_type', 'stagiaires').in('id', attachedDocumentIds)
        .then((r: any) => { ctx.recentDocuments = r.data || []; })
    );
  }

  await Promise.all(fetches);

  // RAG — fetch content of explicitly attached documents
  if (attachedDocumentIds.length > 0) {
    const { data: docs } = await supabaseAdmin
      .from('documents')
      .select('id, name, file_url')
      .eq('tenant_id', tenantId)
      .neq('resource_type', 'stagiaires')
      .in('id', attachedDocumentIds);

    // Un document joint dont le contenu n'a pas pu être lu ne doit JAMAIS
    // disparaître en silence : le modèle sait qu'un fichier est joint (le
    // message de la personne le dit), et sans cette mention il en décrit le
    // contenu de tête — un suivi de réserves lu comme « 5 réserves AOR »
    // inventées, puis des tâches créées dessus. La mention dit le fait, et
    // la règle du prompt (systemPrompts.ts) interdit d'en deviner le contenu.
    const markUnread = (doc: any, reason: string) => {
      ctx.documentContents.push({
        id: doc.id,
        name: doc.name,
        content: `[CONTENU NON LU : ${reason}. Tu n'as reçu AUCUNE donnée de ce fichier. Dis-le explicitement à l'utilisateur, ne décris rien de son contenu et ne crée aucun enregistrement à partir de lui.]`,
      });
    };

    const contentFetches = ((docs as any[]) || []).map((doc: any) => {
      const docStart = Date.now();
      return withTimeout((async () => {
      try {
        const lowerName = String(doc.name || '').toLowerCase();

        // documents.file_url is stored as a getPublicUrl()-shaped string,
        // but the "documents" bucket (like every other business-document
        // bucket) is private — a plain fetch() against it 401/403s (see
        // server/storagePaths.ts). That silently broke content extraction
        // for every attached document, not just PDFs: the PDF/DOCX parsing
        // added here never actually worked end-to-end in production because
        // the byte fetch it was built on top of was already failing before
        // it ever got to parse anything. The service-role client can read
        // the object directly via Storage's download() API instead, which
        // bypasses the bucket's privacy the same way a table query bypasses
        // RLS — no signed URL needed.
        const fetched = await readStorageObject(supabaseAdmin, tenantId, doc.file_url);
        if (!fetched) {
          markUnread(doc, 'le fichier est introuvable ou inaccessible dans le stockage');
          return;
        }
        const { buffer, contentType } = fetched;

        // Une photo (carte de visite, panneau, véhicule d'entreprise...) part
        // en vision native quand le fournisseur actif sait la lire — jamais
        // par l'OCR texte (ocrDocument/Tesseract), conçu pour un texte scanné
        // à plat. Sur une photo prise en perspective, Tesseract ne produit
        // pas "un peu moins bon" que la vision : il produit du bruit
        // incohérent, que le modèle "corrige" ensuite en une donnée plausible
        // mais fausse, sans jamais avoir vu les pixels réels. Voir LlmImage
        // dans llm/types.ts.
        const imageMime = visionMimeType(lowerName);
        const visionAllowed = supportsVision && (!visionDocumentIds || visionDocumentIds.includes(doc.id));
        const imageSlots = () => maxImages - ctx.documentImages.length;
        if (imageMime) {
          if (visionAllowed && imageSlots() >= 1) {
            ctx.documentImages.push({ id: doc.id, name: doc.name, mimeType: imageMime, data: buffer });
            return;
          }
          // Fournisseur sans vision (ex. Mistral) : reste sur l'OCR texte
          // classique ci-dessous, dégradé mais honnête — c'est le chemin
          // isOcrCandidate/ocrDocument existant, inchangé.
        }

        // Moteur Nomic choisi dans /admin : lecture complète (couche texte,
        // OCR, tableaux) d'un PDF ou d'un document Office — après la branche
        // vision ci-dessus, qui reste préférée pour une photo. Null = moteur
        // local, y compris après un échec de Nomic.
        const nomicText = await parseWithActiveEngine(lowerName, buffer);
        if (nomicText) {
          ctx.documentContents.push({
            id: doc.id,
            name: doc.name,
            content: '[Document lu par Nomic Parse.]\n\n' + nomicText.slice(0, MAX_DOC_BYTES),
          });
          console.log(`[agent context] document "${doc.name}" extracted by Nomic in ${Date.now() - docStart}ms (${nomicText.length} chars)`);
          return;
        }

        let text: string | null = null;
        let ocrNote = '';
        if (lowerName.endsWith('.pdf')) {
          // CCTP, RC and other tender/contract documents are almost always
          // PDFs — this used to be silently dropped by the content-type
          // check below (application/pdf matches none of text/json/csv/xml),
          // so an attached PDF's metadata showed up in the prompt but its
          // content never did, and the agent would truthfully say it never
          // received the document.
          text = (await pdfParse(buffer)).text;
        } else if (lowerName.endsWith('.docx')) {
          text = (await mammoth.extractRawText({ buffer })).value;
        } else if (isSpreadsheetName(lowerName)) {
          // Classeur Excel / ODS : chaque onglet est rendu ligne à ligne, le
          // nom des onglets en tête, pour que l'agent sache ce qui existe.
          text = spreadsheetToText(buffer, MAX_DOC_BYTES);
        } else if (contentType.includes('text') || contentType.includes('json') || contentType.includes('csv') || contentType.includes('xml')) {
          // Everything else without a dedicated extractor above (images,
          // legacy .doc...) — only inject text-based content, never binary
          // bytes as if they were readable text.
          text = buffer.toString('utf8');
        } else if (!OCR_IMAGE_EXTENSIONS.some(ext => lowerName.endsWith(ext))) {
          markUnread(doc, `le format de « ${doc.name} » n'est pas pris en charge pour la lecture`);
          return;
        }

        // PDF scanné (aucune couche texte exploitable) : avec un fournisseur
        // vision, ses pages rendues en image partent en vision native pour la
        // même raison que ci-dessus — un PV ou un plan scanné à la va-vite
        // n'est pas plus "plat" qu'une photo, et mérite la même lecture
        // directe plutôt qu'un détour par Tesseract.
        if (lowerName.endsWith('.pdf') && visionAllowed && imageSlots() >= 1 && (!text || text.trim().length < OCR_MIN_TEXT_CHARS)) {
          const rendered = await rasterizeFirstPages(buffer, ocrMaxPages()).catch(() => null);
          const pages = rendered?.pages;
          // Toutes les pages lues ou aucune : si elles ne tiennent plus dans le
          // budget d'images, le document retombe sur l'OCR texte ci-dessous.
          // Au-delà de la limite de lecture, l'agent est prévenu : un plan lu à
          // moitié serait sinon pris pour complet.
          if (pages && pages.length > 0 && pages.length <= imageSlots()) {
            if (rendered!.truncated) {
              ctx.documentContents.push({ id: doc.id, name: doc.name, content: partialScanNote(pages.length) });
            }
            pages.forEach((page, i) => {
              ctx.documentImages.push({ id: doc.id, name: `${doc.name} (page ${i + 1})`, mimeType: 'image/png', data: page });
            });
            return;
          }
          // pdftoppm absent de ce serveur : retombe sur l'OCR texte ci-dessous
          // plutôt que de laisser le document sans aucun contenu.
        }

        // PDF scanné sans fournisseur vision, ou image sur un fournisseur
        // sans vision : dernier recours par reconnaissance de caractères. Le
        // résultat remplace le texte vide, et si l'OCR n'est pas disponible
        // sur ce serveur on injecte la raison plutôt que rien, pour que
        // l'agent puisse le dire.
        if (isOcrCandidate(lowerName, text)) {
          const ocrStart = Date.now();
          const ocr = await ocrDocument(lowerName, buffer).catch((e: any) => {
            console.log(`[agent context] OCR failed for "${doc.name}": ${e?.message}`);
            return null;
          });
          if (ocr?.text?.trim()) {
            text = ocr.text;
            ocrNote = `[Document sans couche texte : contenu reconstitué par OCR sur ${ocr.pages} page(s). Des erreurs de reconnaissance sont possibles.]\n\n`;
            console.log(`[agent context] document "${doc.name}" OCR'd in ${Date.now() - ocrStart}ms (${ocr.pages} pages, ${ocr.text.length} chars)`);
          } else if (ocr?.unavailableReason && !text?.trim()) {
            ctx.documentContents.push({
              id: doc.id,
              name: doc.name,
              content: `[Ce document ne contient pas de texte sélectionnable (document scanné) et n'a pas pu être lu : ${ocr.unavailableReason}. Dis-le explicitement à l'utilisateur et propose-lui de fournir une version texte.]`,
            });
            return;
          }
        }

        if (!text || !text.trim()) {
          markUnread(doc, 'le fichier ne contient aucun texte exploitable');
          return;
        }
        const scanNote = lowerName.endsWith('.pdf') && !ocrNote
          ? scannedPagesNote(await findScannedPages(buffer))
          : '';
        ctx.documentContents.push({
          id: doc.id,
          name: doc.name,
          content: scanNote + ocrNote + text.slice(0, MAX_DOC_BYTES),
        });
        console.log(`[agent context] document "${doc.name}" extracted in ${Date.now() - docStart}ms (${text.length} chars)`);
      } catch (e: any) {
        // skip unreadable documents silently, but still log it — same
        // reasoning as the timing logs in routes.ts: an extraction failure
        // here was previously invisible, indistinguishable from "the
        // document just has no useful content".
        console.log(`[agent context] document "${doc.name}" extraction failed after ${Date.now() - docStart}ms: ${e?.message}`);
        markUnread(doc, 'la lecture du fichier a échoué (fichier corrompu ou protégé)');
      }
    })(), isOcrLikely(doc.name) ? OCR_EXTRACTION_TIMEOUT_MS : DOC_EXTRACTION_TIMEOUT_MS).catch(() => {
      // Timed out (or any other rejection) — skip this document, same as an
      // extraction error above.
      console.log(`[agent context] document "${doc.name}" extraction timed out after ${Date.now() - docStart}ms`);
      markUnread(doc, 'la lecture du fichier a dépassé le délai imparti');
    });
    });

    await Promise.all(contentFetches);
  }

  // Bibliothèque de connaissances de l'agent — auto-injectée à chaque tour,
  // comme firm_knowledge, jamais conditionnée par attachedDocumentIds : ces
  // documents (documents.resource_type = 'agents', resource_id = l'agent)
  // ont été déposés une fois pour toutes par l'architecte via
  // ResourceAttachments sur la fiche agent, pas joints à CE message.
  if (knowledgeEnabled) {
    const { data: knowledgeDocs } = await supabaseAdmin
      .from('documents')
      .select('id, name, file_url')
      .eq('tenant_id', tenantId)
      .eq('resource_type', 'agents')
      .eq('resource_id', currentAgentId)
      .order('uploaded_at', { ascending: false })
      .limit(MAX_KNOWLEDGE_DOCS);

    const knowledgeFetches = ((knowledgeDocs as any[]) || []).map((doc: any) =>
      withTimeout(
        extractKnowledgeDocText(supabaseAdmin, tenantId, doc, false).then(text => {
          if (text) ctx.knowledgeDocuments.push({ title: doc.name, excerpt: text.slice(0, MAX_KNOWLEDGE_DOC_CHARS) });
        }),
        KNOWLEDGE_EXTRACTION_TIMEOUT_MS
      ).catch((e: any) => {
        // Même logique que l'extraction des pièces jointes : un document
        // illisible ou trop lent est ignoré, jamais bloquant pour le tour.
        console.log(`[agent context] knowledge document "${doc.name}" extraction failed: ${e?.message}`);
      })
    );
    await Promise.all(knowledgeFetches);
  }

  return ctx;
}
