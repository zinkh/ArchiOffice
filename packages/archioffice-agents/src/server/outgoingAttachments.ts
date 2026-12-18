// Pièces jointes SORTANTES d'un brouillon de mail : des documents déjà rangés dans la GED du cabinet
// (document_id), relus par l'API en boucle locale avec le jeton de la personne, puis rendus au format
// que POST /api/mail/drafts accepte déjà (`{ filename, content base64, contentType }`, voir
// server/emailAttachments.ts). L'agent ne manipule jamais d'octets ni de base64 : il nomme des documents.
//
// Les plafonds reprennent ceux du serveur (20 pièces, 25 Mo décodés au total) pour refuser ICI, avec un
// message clair, plutôt qu'avec un 400 générique après avoir téléchargé les fichiers.
import type { InternalAuth } from './internalApi.js';
import { downloadAttachedDocumentBytes } from './documentTools.js';
import { findDocument } from './docxFillTool.js';

export const MAX_OUTGOING_ATTACHMENTS = 20;
export const MAX_OUTGOING_ATTACHMENTS_BYTES = 25 * 1024 * 1024;

export interface OutgoingAttachment {
  filename: string;
  content: string;
  contentType?: string;
  encoding: 'base64';
}

export type OutgoingAttachmentsResult =
  | { ok: true; attachments: OutgoingAttachment[]; noms: string[] }
  | { ok: false; error: string };

/** Identifiants de documents : liste de chaînes, doublons retirés, ordre conservé. */
export function parseDocumentIds(raw: unknown): { ids: string[] } | { error: string } {
  if (raw === undefined || raw === null) return { ids: [] };
  if (!Array.isArray(raw) || raw.some(x => typeof x !== 'string' || !x.trim())) {
    return { error: "document_ids doit être une liste d'identifiants de documents (list_documents)." };
  }
  const ids = [...new Set((raw as string[]).map(x => x.trim()))];
  if (ids.length > MAX_OUTGOING_ATTACHMENTS) return { error: `Au plus ${MAX_OUTGOING_ATTACHMENTS} pièces jointes par message.` };
  return { ids };
}

/**
 * Relit chaque document de la GED et le prépare comme pièce jointe. Tout ou rien : un document introuvable,
 * illisible ou trop lourd refuse l'ensemble, pour qu'un brouillon ne parte jamais avec une pièce en moins
 * sans que personne ne le sache.
 */
export async function loadOutgoingAttachments(baseUrl: string, auth: InternalAuth, ids: string[]): Promise<OutgoingAttachmentsResult> {
  const attachments: OutgoingAttachment[] = [];
  const noms: string[] = [];
  let total = 0;
  const tooBig = { ok: false as const, error: `Les pièces jointes dépassent ${MAX_OUTGOING_ATTACHMENTS_BYTES / (1024 * 1024)} Mo (limite d'un message).` };
  for (const id of ids) {
    const doc = await findDocument(baseUrl, auth, id);
    if (!doc) return { ok: false, error: `Document ${id} introuvable pour ce cabinet : utilise list_documents pour retrouver l'identifiant.` };
    if (doc.size_bytes && total + doc.size_bytes > MAX_OUTGOING_ATTACHMENTS_BYTES) return tooBig;
    const bytes = await downloadAttachedDocumentBytes(baseUrl, auth, doc);
    if (!Buffer.isBuffer(bytes)) return { ok: false, error: `« ${doc.name || id} » : ${bytes.error}` };
    total += bytes.length;
    if (total > MAX_OUTGOING_ATTACHMENTS_BYTES) return tooBig;
    if (bytes.length === 0) return { ok: false, error: `« ${doc.name || id} » est vide : il ne peut pas être joint.` };
    attachments.push({
      filename: String(doc.name || `document-${id}`),
      content: bytes.toString('base64'),
      ...(typeof doc.mime_type === 'string' && doc.mime_type ? { contentType: doc.mime_type } : {}),
      encoding: 'base64',
    });
    noms.push(String(doc.name || id));
  }
  return { ok: true, attachments, noms };
}
