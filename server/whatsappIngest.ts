// Archivage d'un message de groupe WhatsApp reçu d'Evolution API (événement messages.upsert) :
// le texte va dans whatsapp_messages, le fichier dans les Documents de l'affaire rattachée.
// Voir supabase/migrate_whatsapp_groups.sql et server/routes/whatsapp.ts.
import { createHash, randomUUID } from 'node:crypto';
import { DANGEROUS_EXTENSIONS } from './documentUpload';
import { buildDocumentFolderPath } from './externalStorage/businessFolderPath';
import { sanitizeFilename } from './sanitizeFilename';
import { safeSegment } from './storageKey';
import type { StoreBusinessFile } from './externalStorage/storeBusinessFile';

/** Au-delà, le fichier n'est pas repris (même plafond que le dépôt manuel). */
export const MAX_MEDIA_BYTES = 50 * 1024 * 1024;

export const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex');

export interface ParsedWhatsAppMessage {
  groupJid: string;
  waMessageId: string;
  fromMe: boolean;
  authorName: string;
  authorPhone: string;
  text: string;
  hasMedia: boolean;
  fileName: string | null;
  mimetype: string | null;
  base64: string | null;
  sentAt: string;
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

const MEDIA_KINDS: Array<{ key: string; fallbackName: string; fallbackMime: string }> = [
  { key: 'documentMessage', fallbackName: 'document', fallbackMime: 'application/octet-stream' },
  { key: 'imageMessage', fallbackName: 'photo.jpg', fallbackMime: 'image/jpeg' },
  { key: 'videoMessage', fallbackName: 'video.mp4', fallbackMime: 'video/mp4' },
  { key: 'audioMessage', fallbackName: 'audio.ogg', fallbackMime: 'audio/ogg' },
];

/** Le message utile d'un événement Evolution, ou null (autre événement, conversation privée, statut). */
export function parseEvolutionEvent(body: any): ParsedWhatsAppMessage | null {
  const event = str(body?.event).toLowerCase().replace(/_/g, '.');
  if (event !== 'messages.upsert') return null;
  const data = Array.isArray(body?.data) ? body.data[0] : body?.data;
  const jid = str(data?.key?.remoteJid);
  const waMessageId = str(data?.key?.id);
  if (!jid.endsWith('@g.us') || !waMessageId) return null;

  // Un fichier avec légende arrive parfois enveloppé dans documentWithCaptionMessage.
  const raw = data?.message ?? {};
  const message = raw.documentWithCaptionMessage?.message ?? raw;
  const kind = MEDIA_KINDS.find(k => message?.[k.key]);
  const media = kind ? message[kind.key] : null;
  const text = str(message.conversation) || str(message.extendedTextMessage?.text) || str(media?.caption);
  if (!text && !media) return null;

  const participant = str(data?.key?.participant) || str(data?.participant);
  const seconds = Number(data?.messageTimestamp);
  return {
    groupJid: jid,
    waMessageId,
    fromMe: !!data?.key?.fromMe,
    authorName: str(data?.pushName).trim().slice(0, 120),
    authorPhone: participant.split('@')[0].replace(/\D/g, '').slice(0, 20),
    text: text.slice(0, 20_000),
    hasMedia: !!media,
    fileName: media ? (str(media.fileName).trim() || kind!.fallbackName) : null,
    mimetype: media ? (str(media.mimetype).split(';')[0].trim() || kind!.fallbackMime) : null,
    base64: media ? (str(raw.base64) || str(message.base64) || str(data?.base64) || null) : null,
    sentAt: Number.isFinite(seconds) && seconds > 0 ? new Date(seconds * 1000).toISOString() : new Date().toISOString(),
  };
}

export type IngestStatus = 'ignored' | 'duplicate' | 'stored';

export interface IngestDeps {
  db: any;
  storeBusinessFile: StoreBusinessFile;
  checkQuota: (tenantId: string, resource: 'projects' | 'users' | 'documents') => Promise<void>;
  /** Télécharge le fichier quand l'événement ne le porte pas (Evolution : getBase64FromMediaMessage). */
  fetchMedia?: (msg: ParsedWhatsAppMessage) => Promise<{ base64: string; mimetype?: string; fileName?: string } | null>;
}

const extensionOf = (name: string): string => (name.split('.').pop() || '').toLowerCase();

async function storeMedia(deps: IngestDeps, tenantId: string, project: any, msg: ParsedWhatsAppMessage): Promise<{ documentId: string } | { status: 'skipped' | 'failed'; reason: string }> {
  let base64 = msg.base64;
  let mimetype = msg.mimetype || 'application/octet-stream';
  let fileName = msg.fileName || 'document';
  if (!base64 && deps.fetchMedia) {
    const fetched = await deps.fetchMedia(msg);
    if (fetched?.base64) { base64 = fetched.base64; mimetype = fetched.mimetype || mimetype; fileName = fetched.fileName || fileName; }
  }
  if (!base64) return { status: 'failed', reason: 'Fichier non transmis par la passerelle.' };
  const buffer = Buffer.from(base64.replace(/^data:[^,]+,/, ''), 'base64');
  if (!buffer.length) return { status: 'failed', reason: 'Fichier vide.' };
  if (buffer.length > MAX_MEDIA_BYTES) return { status: 'skipped', reason: 'Fichier trop volumineux.' };
  if (DANGEROUS_EXTENSIONS.has(extensionOf(fileName))) return { status: 'skipped', reason: 'Type de fichier non autorisé.' };

  await deps.checkQuota(tenantId, 'documents');
  const id = randomUUID();
  const phase = 'Général';
  const stored = await deps.storeBusinessFile({
    tenantId, bucket: 'documents',
    folderPath: buildDocumentFolderPath(project, phase, ['WhatsApp']),
    fileName,
    supabasePath: `${tenantId}/${project.id}/${safeSegment(phase)}/${id}/${sanitizeFilename(fileName)}`,
  }, buffer, mimetype);
  const uploadedAt = msg.sentAt;
  const uploadedBy = msg.authorName ? `${msg.authorName} (WhatsApp)` : 'WhatsApp';
  const description = msg.text || null;
  const { error } = await deps.db.from('documents').insert({
    id, tenant_id: tenantId, project_id: project.id, resource_type: 'projects', resource_id: project.id,
    name: fileName, category: 'Autre', phase, version: 1, file_url: stored.fileUrl, storage_backend: stored.storageBackend,
    mime_type: mimetype, size_bytes: stored.sizeBytes, uploaded_by: uploadedBy, uploaded_at: uploadedAt, description,
    indice: 'A', doc_statut: 'en_cours', validation_status: 'pending',
  });
  if (error) throw error;
  await deps.db.from('document_versions').insert({
    id: randomUUID(), tenant_id: tenantId, document_id: id, version: 1, file_url: stored.fileUrl,
    storage_backend: stored.storageBackend, uploaded_by: uploadedBy, uploaded_at: uploadedAt, description, size_bytes: stored.sizeBytes,
  });
  return { documentId: id };
}

/**
 * Archive un message pour un cabinet. Idempotent : un message déjà vu (même groupe, même identifiant)
 * n'est ni réenregistré ni redéposé. Un groupe non rattaché à une affaire, ou désactivé, est ignoré.
 */
export async function ingestWhatsAppMessage(deps: IngestDeps, tenantId: string, msg: ParsedWhatsAppMessage): Promise<IngestStatus> {
  const { db } = deps;
  const { data: group } = await db.from('whatsapp_groups').select('*')
    .eq('tenant_id', tenantId).eq('group_jid', msg.groupJid).maybeSingle();
  if (!group || group.enabled === false) return 'ignored';

  const { data: seen } = await db.from('whatsapp_messages').select('id')
    .eq('group_id', group.id).eq('wa_message_id', msg.waMessageId).maybeSingle();
  if (seen) return 'duplicate';

  const messageId = randomUUID();
  const { error: insertError } = await db.from('whatsapp_messages').insert({
    id: messageId, tenant_id: tenantId, group_id: group.id, project_id: group.project_id, wa_message_id: msg.waMessageId,
    author_name: msg.authorName, author_phone: msg.authorPhone, from_me: msg.fromMe, body: msg.text,
    file_name: msg.fileName, media_status: msg.hasMedia ? 'failed' : 'none', sent_at: msg.sentAt,
  });
  // Deux livraisons simultanées du même événement : l'unicité de la base départage.
  if (insertError) { if (insertError.code === '23505') return 'duplicate'; throw insertError; }

  if (msg.hasMedia) {
    let result: Awaited<ReturnType<typeof storeMedia>>;
    try {
      const { data: project } = await db.from('projects').select('id,name,project_code').eq('tenant_id', tenantId).eq('id', group.project_id).maybeSingle();
      result = project ? await storeMedia(deps, tenantId, project, msg) : { status: 'failed', reason: 'Affaire introuvable.' };
    } catch (e: any) {
      console.error('[whatsapp] dépôt du fichier impossible', e?.message ?? e);
      result = { status: 'failed', reason: String(e?.message ?? 'Dépôt impossible.').slice(0, 300) };
    }
    const patch = 'documentId' in result
      ? { media_status: 'stored', document_id: result.documentId, media_error: null }
      : { media_status: result.status, media_error: result.reason };
    await db.from('whatsapp_messages').update(patch).eq('id', messageId);
  }
  await db.from('whatsapp_groups').update({ last_message_at: msg.sentAt }).eq('id', group.id);
  return 'stored';
}
