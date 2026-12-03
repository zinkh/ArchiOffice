// Lecture d'un document du DOE par pages, et appel au modèle IA du cabinet (crédits réservés, appelés, réglés).
// Sert à deux propositions que personne n'enregistre sans relecture : la composition d'un fichier (fiches, plans)
// et les ouvrages exécutés. Le texte vient de la couche texte du PDF, sinon du Tesseract local (jamais Nomic).
import pdfParse from 'pdf-parse';
import { MAX_SOURCE_BYTES, ragOcrMaxPages } from '../knowledge/documentSource';
import { decouperPages } from '../../src/lib/doeOuvrages';

/** En dessous, un PDF est tenu pour un scan : la lecture passe par l'OCR (même seuil que ocr.ts). */
const SEUIL_COUCHE_TEXTE = 200;

/** Texte d'un PDF page par page (la couche texte, sans OCR). */
export async function pagesPdf(buffer: Buffer): Promise<string[]> {
  const pages: string[] = [];
  await pdfParse(buffer, {
    pagerender: async (page: any) => {
      const contenu = await page.getTextContent({ normalizeWhitespace: true, disableCombineTextItems: false });
      let derniereLigne: number | undefined;
      let texte = '';
      for (const item of contenu.items) {
        const y = item.transform?.[5];
        texte += derniereLigne === undefined || derniereLigne === y ? item.str : `\n${item.str}`;
        derniereLigne = y;
      }
      pages.push(texte);
      return texte;
    },
  });
  return pages;
}

export interface LectureDocument { pages: string[]; ocr: boolean }

/** Pages d'un document stocké, ou null s'il est introuvable, trop gros ou illisible. */
export async function lireParPages(
  db: any, tenantId: string, doc: { id: string; name: string; file_url: string },
): Promise<LectureDocument | null> {
  const { extractKnowledgeDocText, readStorageObject } = await import('@zinkh/archioffice-agents/server');
  const lu = await readStorageObject(db, tenantId, doc.file_url);
  if (!lu || lu.buffer.length > MAX_SOURCE_BYTES) return null;
  const estPdf = /\.pdf$/i.test(doc.name);
  if (estPdf) {
    const pages = await pagesPdf(lu.buffer).catch(() => [] as string[]);
    if (pages.join('').trim().length >= SEUIL_COUCHE_TEXTE) return { pages, ocr: false };
  }
  const texte = await extractKnowledgeDocText(db, tenantId, doc, false, ragOcrMaxPages()).catch(() => null);
  if (!texte?.trim()) return null;
  return { pages: decouperPages(texte), ocr: estPdf };
}

export interface DepsIA {
  supabaseAdmin: any;
  getTenantId: (userId: string) => Promise<string>;
  reserveAiCredit: (tenantId: string, estimateCents: number) => Promise<boolean>;
  settleAiCredit: (params: {
    tenantId: string; userId: string; agentId: string | null; conversationId: string | null;
    endpointType: 'doe_ai'; provider: string; model: string; reservedCents: number;
    inputTokens: number; outputTokens: number;
  }) => Promise<{ newBalance: number; costCents: number }>;
  refundAiCredit: (tenantId: string, cents: number) => Promise<void>;
  estimateReserveCents: (provider: string, model: string, inputTokens: number) => Promise<number>;
}

export class ErreurIA extends Error {
  constructor(message: string, public status: number, public code?: string) { super(message); }
}

const DELAI_MODELE_MS = 110_000;

/** Un appel au modèle du cabinet : réserve, appel, règlement ; remboursement si le fournisseur échoue. */
export async function appelerModele(deps: DepsIA, tenantId: string, userId: string, system: string, prompt: string): Promise<string> {
  const { resolveLlmProvider, getTenantAiConfig } = await import('@zinkh/archioffice-agents/server/llm');
  let provider;
  try {
    provider = resolveLlmProvider(await getTenantAiConfig(deps.supabaseAdmin, tenantId));
  } catch (e: any) {
    if (e?.code === 'LLM_NOT_CONFIGURED') throw new ErreurIA(e.message, 503);
    throw e;
  }
  const reserve = await deps.estimateReserveCents(provider.id, provider.model, Math.ceil((prompt.length + system.length) / 4));
  if (!(await deps.reserveAiCredit(tenantId, reserve))) {
    throw new ErreurIA('Crédit IA épuisé. Veuillez recharger votre compte.', 402, 'NO_TOKENS');
  }
  let resultat;
  try {
    resultat = await provider.chat({ system, messages: [{ role: 'user', content: prompt }], timeoutMs: DELAI_MODELE_MS });
  } catch (e) {
    await deps.refundAiCredit(tenantId, reserve).catch(() => {});
    throw e;
  }
  await deps.settleAiCredit({
    tenantId, userId, agentId: null, conversationId: null, endpointType: 'doe_ai',
    provider: provider.id, model: provider.model, reservedCents: reserve,
    inputTokens: resultat.usage.inputTokens, outputTokens: resultat.usage.outputTokens,
  });
  return resultat.text;
}

/** Premier objet ou tableau JSON d'une réponse de modèle, ou null. */
export function extraireJson(texte: string): any | null {
  const m = texte.match(/\{[\s\S]*\}|\[[\s\S]*\]/);
  if (!m) return null;
  try { return JSON.parse(m[0]); } catch { return null; }
}
