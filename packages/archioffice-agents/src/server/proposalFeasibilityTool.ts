// Étude de faisabilité d'une proposition (volet « Étude de faisabilité » du détail d'une proposition).
// Table proposal_feasibility_sections (une ligne par rubrique), lue par
// GET /api/proposals/:id/feasibility et écrite par POST / PUT / DELETE sur la même route
// (server/routes/proposalFeasibility.ts) ; indice et date de diffusion dans
// proposals.feasibility_indice / feasibility_issue_date, écrits par PUT .../feasibility-meta.
//
// L'outil n'est qu'un client de ces routes : mêmes plafonds, même cloisonnement par cabinet que
// l'écran. Il lit, crée, réécrit, réordonne et retire des RUBRIQUES, et règle l'indice et la date.
//
// Volontairement hors périmètre : les extraits de cartes (illustrations, jamais touchés : une
// réécriture de rubrique les conserve), la rédaction par l'IA du serveur (plan Enterprise, crédits)
// et les exports. Réécrire un texte existant, ou retirer une rubrique, passe par la confirmation
// en deux temps (needs_confirmation puis confirm: true), comme delete_record.
import type { FunctionDeclarationLike } from './toolTypes.js';
import type { InternalAuth } from './internalApi.js';
import { failure, makeRequest, norm, text, type Json, type ToolRequest } from './toolRequest.js';
import { buildRecordUrl } from './recordLinks.js';
import { depositDocument, downloadAttachedDocumentBytes, fetchAttachedDocuments, toSummary } from './documentTools.js';
import { findDocument } from './docxFillTool.js';
import { internalHeaders } from './internalApi.js';

export const MANAGE_PROPOSAL_FEASIBILITY_TOOL_NAME = 'manage_proposal_feasibility';

const ACTIONS = ['list', 'read', 'add', 'update', 'remove', 'reorder', 'set_meta', 'list_attachments', 'attach', 'detach'];
const ATTACHMENT_CATEGORY = 'Étude de faisabilité';
const MAX_ATTACH_BYTES = 25 * 1024 * 1024;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_TITLE = 200;
const MAX_CONTENT = 50_000;
const MAX_INSTRUCTIONS = 2_000;
const MAX_INDICE = 4;

type Result = { response: Json; summary?: string };

export const MANAGE_PROPOSAL_FEASIBILITY_TOOL: FunctionDeclarationLike = {
  name: MANAGE_PROPOSAL_FEASIBILITY_TOOL_NAME,
  description:
    "Lit et écrit l'ÉTUDE DE FAISABILITÉ d'une proposition (volet « Étude de faisabilité » du détail d'une proposition) : des rubriques ordonnées (terrain, urbanisme, risques, programme...) avec leur texte, plus l'indice et la date de diffusion. " +
    "Utilise cet outil dès que l'utilisateur demande de lire, rédiger, compléter, corriger ou ranger la faisabilité d'une proposition, jamais update_record sur proposals ni une tâche comme substitut. " +
    "proposal_id : search_records sur proposals. " +
    "list : indice, date, rubriques (titre, état, longueur) ; read : le texte complet d'une rubrique (section_id ou title). " +
    "add : crée une rubrique (title obligatoire, content et instructions facultatifs ; un titre déjà présent, sans tenir compte de la casse, est refusé). " +
    "update : change title, content ou instructions d'une rubrique ; remplacer un texte déjà rédigé demande une confirmation en deux temps, compléter une rubrique vide non. Pour COMPLÉTER un texte existant, relis-le avec read et renvoie le texte entier. " +
    "remove : retire une rubrique (confirmation en deux temps). reorder : section_ids dans le nouvel ordre. set_meta : indice (4 caractères au plus, ex. « A », « B ») et/ou date_diffusion (YYYY-MM-DD) ; une valeur vide efface. " +
    "PIÈCES JOINTES (plans, relevés, notices, études de sol...) : elles se rangent sur la proposition, pas sur une rubrique. list_attachments : documents déjà joints à la proposition. attach : joint à la proposition un document de la GED (document_id, retrouvé par list_documents ou indiqué dans les documents joints au chat) ; il est copié, l'original reste en place, et rejouer avec le même document ne le double pas. detach : retire une pièce jointe de la proposition (attachment_id, confirmation en deux temps). " +
    "N'invente jamais une règle d'urbanisme, un chiffre ou une surface : une information manquante s'écrit « à vérifier ». Les extraits de cartes d'une rubrique ne sont jamais modifiés ; les données publiques du terrain et la rédaction assistée restent sur l'écran.",
  parametersJsonSchema: {
    type: 'object',
    properties: {
      proposal_id: { type: 'string', description: 'Identifiant de la proposition (search_records sur proposals)' },
      action: { type: 'string', enum: ACTIONS, description: 'list, read, add, update, remove, reorder, set_meta, list_attachments, attach ou detach' },
      document_id: { type: 'string', description: "attach : identifiant du document de la GED à joindre à la proposition" },
      attachment_id: { type: 'string', description: "detach : identifiant de la pièce jointe à retirer (list_attachments)" },
      section_id: { type: 'string', description: "Identifiant de la rubrique (read, update, remove) ; à défaut, son titre exact dans title" },
      title: { type: 'string', description: 'add : titre de la nouvelle rubrique. read/update/remove : titre exact de la rubrique visée si section_id manque (pour la renommer, utilise new_title)' },
      new_title: { type: 'string', description: 'update : nouveau titre de la rubrique' },
      content: { type: 'string', description: 'add ou update : texte de la rubrique (remplace tout le texte existant)' },
      instructions: { type: 'string', description: "add ou update : consigne libre pour la rédaction assistée, jamais imprimée dans le document" },
      section_ids: { type: 'array', items: { type: 'string' }, description: 'reorder : identifiants des rubriques dans le nouvel ordre' },
      indice: { type: 'string', description: "set_meta : indice du document (4 caractères au plus) ; vide pour l'effacer" },
      date_diffusion: { type: 'string', description: "set_meta : date de diffusion YYYY-MM-DD ; vide pour l'effacer" },
      confirm: { type: 'boolean', description: "update (remplacement d'un texte rédigé) et remove : laisser vide au premier appel ; true seulement après l'accord explicite de l'utilisateur." },
    },
    required: ['proposal_id', 'action'],
  },
};

const view = (s: Json) => ({
  id: s.id,
  titre: s.title,
  etat: s.status === 'redige' ? 'rédigée' : 'à rédiger',
  caracteres: text(s.content).length,
  consigne: !!text(s.instructions),
  extraits_de_cartes: Array.isArray(s.illustrations) ? s.illustrations.length : 0,
});

const confirmation = (concerne: unknown, extra: Json = {}): Result => ({
  response: { needs_confirmation: true, concerne, ...extra, instruction: "Présente cela à l'utilisateur. Ne rappelle l'outil avec confirm: true qu'après son accord explicite." },
});

async function loadSections(request: ToolRequest, base: string): Promise<{ sections: Json[] } | { error: string }> {
  const { res, json } = await request(base);
  if (!res.ok || !Array.isArray(json)) return { error: json?.error || `Lecture de l'étude de faisabilité impossible (HTTP ${res.status}).` };
  return { sections: json };
}

/** Rubrique désignée par section_id, à défaut par son titre exact (sans tenir compte de la casse). */
function pickSection(sections: Json[], args: Json): { section?: Json; error?: string } {
  const id = text(args.section_id);
  const title = text(args.title);
  if (id) {
    const s = sections.find(x => String(x.id) === id);
    return s ? { section: s } : { error: 'section_id introuvable dans cette étude : utilise list pour retrouver les rubriques.' };
  }
  if (!title) return { error: 'section_id ou title est requis pour désigner la rubrique.' };
  const matches = sections.filter(x => norm(x.title) === norm(title));
  if (matches.length === 1) return { section: matches[0] };
  if (matches.length > 1) return { error: 'plusieurs rubriques portent ce titre : précise section_id.' };
  return { error: `aucune rubrique intitulée « ${title} » : utilise list pour retrouver les rubriques.` };
}

async function readMeta(request: ToolRequest, proposalId: string): Promise<{ meta: Json; titre: string } | { error: string }> {
  const { res, json } = await request('/api/proposals');
  if (!res.ok || !Array.isArray(json)) return { error: json?.error || `Lecture de la proposition impossible (HTTP ${res.status}).` };
  const p = json.find((x: Json) => String(x.id) === proposalId);
  if (!p) return { error: 'Proposition introuvable pour ce cabinet.' };
  return { meta: { indice: p.feasibility_indice || null, date_diffusion: p.feasibility_issue_date || null }, titre: text(p.title) };
}

/**
 * Pièces jointes de la proposition (documents.resource_type = 'proposals') : mêmes routes et mêmes contrôles
 * (cabinet, quota, extensions interdites) que le dépôt manuel, via POST/GET/DELETE /api/documents.
 */
async function manageAttachments(baseUrl: string, auth: InternalAuth, proposalId: string, action: string, args: Json, recordUrl: string | null): Promise<Result> {
  const attached = await fetchAttachedDocuments(baseUrl, auth, 'proposals', proposalId);

  if (action === 'list_attachments') {
    return { response: { proposal_id: proposalId, count: attached.length, pieces_jointes: attached.map(toSummary), record_url: recordUrl } };
  }

  if (action === 'attach') {
    const documentId = text(args.document_id);
    if (!documentId) return failure('document_id est requis pour attach.');
    const doc = await findDocument(baseUrl, auth, documentId);
    if (!doc) return failure("Document introuvable pour ce cabinet : utilise list_documents ou l'identifiant indiqué dans les documents joints.");
    // Rejouer ne double rien : même nom et même taille déjà joints à cette proposition.
    const already = attached.find(d => d.name === doc.name && (d.size_bytes ?? null) === (doc.size_bytes ?? null));
    if (already) return { response: { success: true, deja_jointe: toSummary(already), proposal_id: proposalId, record_url: recordUrl } };
    if (doc.size_bytes && doc.size_bytes > MAX_ATTACH_BYTES) return failure(`Fichier trop volumineux (${Math.round(doc.size_bytes / 1024 / 1024)} Mo, limite ${MAX_ATTACH_BYTES / 1024 / 1024} Mo).`);
    const bytes = await downloadAttachedDocumentBytes(baseUrl, auth, doc);
    if (!Buffer.isBuffer(bytes)) return failure(bytes.error);
    const deposited = await depositDocument(baseUrl, auth, {
      resource: 'proposals',
      resourceId: proposalId,
      fileName: String(doc.name || `document-${documentId}`),
      buffer: bytes,
      mimeType: String(doc.mime_type || 'application/octet-stream'),
      category: ATTACHMENT_CATEGORY,
      description: `Joint à l'étude de faisabilité (copie de ${doc.name || documentId})`,
    });
    if ('error' in deposited) return failure(deposited.error);
    return {
      response: { success: true, jointe: deposited, proposal_id: proposalId, record_url: recordUrl },
      summary: `« ${deposited.file_name} » joint à la faisabilité de la proposition`,
    };
  }

  // detach
  const attachmentId = text(args.attachment_id);
  if (!attachmentId) return failure('attachment_id est requis pour detach (list_attachments).');
  const target = attached.find(d => String(d.id) === attachmentId);
  if (!target) return failure('Pièce jointe introuvable sur cette proposition : utilise list_attachments.');
  if (args.confirm !== true) {
    return confirmation(toSummary(target), { avertissement: 'La pièce jointe sera supprimée de la proposition (le document source de la GED, s\'il existe, n\'est pas touché).' });
  }
  const res = await fetch(`${baseUrl}/api/documents/${encodeURIComponent(attachmentId)}`, { method: 'DELETE', headers: internalHeaders(auth) });
  if (!res.ok) {
    const json: any = await res.json().catch(() => null);
    return failure(json?.error || `Suppression de la pièce jointe impossible (HTTP ${res.status}).`);
  }
  return { response: { success: true, retiree: toSummary(target), proposal_id: proposalId, record_url: recordUrl }, summary: `Pièce jointe « ${target.name} » retirée de la proposition` };
}

export async function manageProposalFeasibility(baseUrl: string, auth: InternalAuth, args: Json): Promise<Result> {
  const proposalId = text(args.proposal_id);
  const action = text(args.action);
  if (!proposalId) return failure('proposal_id est requis.');
  if (!ACTIONS.includes(action)) return failure(`action doit valoir ${ACTIONS.join(', ')}.`);

  const request = makeRequest(baseUrl, auth);
  const base = `/api/proposals/${encodeURIComponent(proposalId)}/feasibility`;
  const recordUrl = buildRecordUrl('proposals', { id: proposalId });

  try {
    if (action === 'set_meta') {
      if (args.indice === undefined && args.date_diffusion === undefined) return failure('indice ou date_diffusion est requis.');
      const known = await readMeta(request, proposalId);
      if ('error' in known) return failure(known.error);
      const indice = args.indice === undefined ? text(known.meta.indice) : text(args.indice);
      const date = args.date_diffusion === undefined ? text(known.meta.date_diffusion) : text(args.date_diffusion);
      if (indice.length > MAX_INDICE) return failure(`L'indice tient en ${MAX_INDICE} caractères au plus.`);
      if (date && !ISO_DATE.test(date)) return failure('date_diffusion doit être au format YYYY-MM-DD.');
      const { res, json } = await request(`${base}-meta`, 'PUT', { indice, issueDate: date });
      if (!res.ok) return failure(json?.error || `Enregistrement de l'indice impossible (HTTP ${res.status}).`);
      return {
        response: { success: true, proposal_id: proposalId, indice: json?.feasibility_indice ?? (indice || null), date_diffusion: json?.feasibility_issue_date ?? (date || null), record_url: recordUrl },
        summary: 'Indice et date de diffusion de la faisabilité mis à jour',
      };
    }

    if (action === 'list_attachments' || action === 'attach' || action === 'detach') {
      return await manageAttachments(baseUrl, auth, proposalId, action, args, recordUrl);
    }

    const loaded = await loadSections(request, base);
    if ('error' in loaded) return failure(loaded.error);
    const { sections } = loaded;

    if (action === 'list') {
      const meta = await readMeta(request, proposalId);
      return {
        response: {
          proposal_id: proposalId,
          ...('error' in meta ? {} : { proposition: meta.titre, ...meta.meta }),
          rubriques: sections.map(view),
          record_url: recordUrl,
        },
      };
    }

    if (action === 'read') {
      const { section, error } = pickSection(sections, args);
      if (!section) return failure(error!);
      return { response: { ...view(section), content: text(section.content), instructions: text(section.instructions), proposal_id: proposalId, record_url: recordUrl } };
    }

    if (action === 'add') {
      const title = text(args.title).slice(0, MAX_TITLE);
      if (!title) return failure('title est requis pour add.');
      const existing = sections.find(s => norm(s.title) === norm(title));
      if (existing) return { response: { success: false, deja_presente: view(existing), error: 'Une rubrique porte déjà ce titre : utilise update pour la modifier.', rubriques: sections.map(view) } };
      const content = typeof args.content === 'string' ? args.content.slice(0, MAX_CONTENT) : '';
      const { res, json } = await request(base, 'POST', { title, content, instructions: typeof args.instructions === 'string' ? args.instructions.slice(0, MAX_INSTRUCTIONS) : '' });
      if (!res.ok) return failure(json?.error || `Création de la rubrique impossible (HTTP ${res.status}).`);
      return { response: { success: true, ajoutee: view(json), proposal_id: proposalId, record_url: recordUrl }, summary: `Rubrique « ${title} » ajoutée à la faisabilité` };
    }

    if (action === 'reorder') {
      const ids: unknown = args.section_ids;
      if (!Array.isArray(ids) || !ids.length || ids.some(x => typeof x !== 'string')) return failure("section_ids (liste d'identifiants) est requis pour reorder.");
      const known = new Set(sections.map(s => String(s.id)));
      const inconnus = (ids as string[]).filter(i => !known.has(i));
      if (inconnus.length) return failure('Identifiants de rubrique inconnus dans cette étude.', { inconnus });
      // Les rubriques non citées gardent leur ordre relatif, à la suite de celles qui sont nommées.
      const named = new Set(ids as string[]);
      const order = [...(ids as string[]), ...sections.map(s => String(s.id)).filter(i => !named.has(i))];
      const { res, json } = await request(`${base}/order`, 'PUT', { ids: order });
      if (!res.ok) return failure(json?.error || `Classement des rubriques impossible (HTTP ${res.status}).`);
      const byId = new Map(sections.map(s => [String(s.id), s]));
      return { response: { success: true, rubriques: order.map(i => view(byId.get(i)!)), proposal_id: proposalId, record_url: recordUrl }, summary: 'Rubriques de la faisabilité réordonnées' };
    }

    // update et remove désignent une rubrique existante.
    const { section, error } = pickSection(sections, args);
    if (!section) return failure(error!);

    if (action === 'remove') {
      if (args.confirm !== true) {
        return confirmation(view(section), { avertissement: `Le texte (${text(section.content).length} caractères) sera perdu ; les extraits de cartes restent dans les documents de la proposition.` });
      }
      const { res, json } = await request(`${base}/${encodeURIComponent(String(section.id))}`, 'DELETE');
      if (!res.ok) return failure(json?.error || `Suppression de la rubrique impossible (HTTP ${res.status}).`);
      return { response: { success: true, retiree: view(section), rubriques: sections.filter(s => s !== section).map(view), proposal_id: proposalId, record_url: recordUrl }, summary: `Rubrique « ${text(section.title)} » retirée de la faisabilité` };
    }

    // update
    const patch: Json = {};
    if (args.new_title !== undefined) {
      const t = text(args.new_title).slice(0, MAX_TITLE);
      if (!t) return failure('new_title ne peut pas être vide.');
      if (sections.some(s => s !== section && norm(s.title) === norm(t))) return failure('Une autre rubrique porte déjà ce titre.');
      patch.title = t;
    }
    if (args.content !== undefined) {
      if (typeof args.content !== 'string') return failure('content doit être un texte.');
      patch.content = args.content.slice(0, MAX_CONTENT);
    }
    if (args.instructions !== undefined) {
      if (typeof args.instructions !== 'string') return failure('instructions doit être un texte.');
      patch.instructions = args.instructions.slice(0, MAX_INSTRUCTIONS);
    }
    if (!Object.keys(patch).length) return failure('new_title, content ou instructions est requis pour update.');

    const previous = text(section.content);
    if (patch.content !== undefined && previous && patch.content !== previous && args.confirm !== true) {
      return confirmation(view(section), {
        avertissement: 'Cette rubrique contient déjà un texte, qui serait remplacé en entier.',
        texte_actuel: previous.slice(0, 1500),
        nouveau_texte: String(patch.content).slice(0, 1500),
      });
    }

    const { res, json } = await request(`${base}/${encodeURIComponent(String(section.id))}`, 'PUT', patch);
    if (!res.ok) return failure(json?.error || `Enregistrement de la rubrique impossible (HTTP ${res.status}).`);
    const updated: Json = { ...section, ...patch, status: patch.content !== undefined ? (text(patch.content) ? 'redige' : 'a_rediger') : section.status };
    return { response: { success: true, mise_a_jour: view(updated), proposal_id: proposalId, record_url: recordUrl }, summary: `Rubrique « ${text(updated.title)} » mise à jour` };
  } catch (e: any) {
    return failure(e?.message || "Mise à jour de l'étude de faisabilité impossible.");
  }
}
