// Envoi par e-mail d'une diffusion de document (POST /api/documents/:id/diffusions avec `send`).
// Selon la taille : petit fichier en pièce jointe, gros fichier par un lien temporaire signé. Le lien reprend les
// mécanismes existants : jeton signé pour l'espace du cabinet (externalTicket, route /api/storage/external/, hors
// authentification), URL signée Supabase sinon. Jamais d'adresse saisie par le client pour l'expéditeur (emailSender).
import nodemailer from 'nodemailer';
import { sendViaAccount } from './mailSend';
import { tenantScopedFrom } from './tenantScopedFrom';
import { resolveEmailSender } from './emailSender';
import { isExternalRef, parseExternalRef } from './externalStorage/externalRef';
import { getConnectionById } from './externalStorage/externalConnection';
import { createProvider } from './externalStorage/providerFactory';
import { signExternalTicket } from './externalStorage/externalTicket';
import { parseStorageRef, PRIVATE_STORAGE_BUCKETS } from './storagePaths';

/** Au-delà, le fichier part par un lien : la plupart des messageries refusent les messages de plus de 20 à 25 Mo. */
export const DIFFUSION_ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;
export const DIFFUSION_LINK_VALID_DAYS = 7;
const DAY_SECONDS = 24 * 60 * 60;

export type DiffusionFile =
  | { kind: 'attachment'; filename: string; content: Buffer; contentType: string }
  | { kind: 'link'; url: string; validDays: number };

const escapeHtml = (v: string) => v.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

/** Objet et corps du message (texte et HTML), sobres. */
export function diffusionMailContent(p: {
  recipient: string; documentName: string; indice?: string | null; agencyName?: string | null; senderName?: string | null;
  notes?: string | null; file: DiffusionFile;
}): { subject: string; text: string; html: string } {
  const indice = p.indice ? ` (indice ${p.indice})` : '';
  const subject = `Diffusion : ${p.documentName}${indice}`;
  const lines = [`Bonjour ${p.recipient},`, '', p.file.kind === 'attachment'
    ? `Veuillez trouver ci-joint le document « ${p.documentName} »${indice}.`
    : `Le document « ${p.documentName} »${indice} est trop volumineux pour être joint à ce message. Vous pouvez le télécharger par le lien ci-dessous, valable ${p.file.validDays} jours :`];
  if (p.file.kind === 'link') lines.push('', p.file.url);
  if (p.notes?.trim()) lines.push('', p.notes.trim());
  lines.push('', 'Cordialement,', [p.senderName, p.agencyName].filter(Boolean).join(' - '));
  const text = lines.join('\n').trim();
  const url = p.file.kind === 'link' ? p.file.url : null;
  const html = `<p>${lines.map(l => (url && l === url ? `<a href="${escapeHtml(url)}">${escapeHtml(url)}</a>` : escapeHtml(l))).join('<br/>')}</p>`;
  return { subject, text, html };
}

/** Choisit pièce jointe ou lien selon la taille connue du fichier. */
export async function prepareDiffusionFile(
  supabaseAdmin: any, tenantId: string, doc: { name: string; file_url: string; mime_type?: string | null; size_bytes?: number | null },
): Promise<DiffusionFile> {
  const small = typeof doc.size_bytes === 'number' && doc.size_bytes > 0 && doc.size_bytes <= DIFFUSION_ATTACHMENT_MAX_BYTES;
  const contentType = doc.mime_type || 'application/octet-stream';

  if (isExternalRef(doc.file_url)) {
    const ref = parseExternalRef(doc.file_url);
    if (!ref) throw new Error('Référence de stockage invalide.');
    const connection = await getConnectionById(supabaseAdmin, tenantId, ref.connectionId);
    if (!connection) throw new Error("La connexion à l'espace de stockage du cabinet n'existe plus.");
    if (small) {
      const stream = await createProvider(connection).openReadStream(ref.externalId);
      const chunks: Buffer[] = [];
      for await (const chunk of stream.body) chunks.push(Buffer.from(chunk));
      return { kind: 'attachment', filename: doc.name, content: Buffer.concat(chunks), contentType };
    }
    const ticket = signExternalTicket({ t: tenantId, c: ref.connectionId, e: ref.externalId, n: ref.fileName || doc.name }, DIFFUSION_LINK_VALID_DAYS * DAY_SECONDS);
    const base = (process.env.APP_URL || 'http://localhost:3000').replace(/\/$/, '');
    return { kind: 'link', url: `${base}/api/storage/external/${encodeURIComponent(ticket)}`, validDays: DIFFUSION_LINK_VALID_DAYS };
  }

  const ref = parseStorageRef(doc.file_url);
  if (!ref || !PRIVATE_STORAGE_BUCKETS.has(ref.bucket) || !ref.path.startsWith(`${tenantId}/`)) throw new Error('Référence de stockage invalide.');
  if (small) {
    const { data, error } = await supabaseAdmin.storage.from(ref.bucket).download(ref.path);
    if (error || !data) throw new Error('Fichier introuvable.');
    return { kind: 'attachment', filename: doc.name, content: Buffer.from(await data.arrayBuffer()), contentType };
  }
  const { data, error } = await supabaseAdmin.storage.from(ref.bucket).createSignedUrl(ref.path, DIFFUSION_LINK_VALID_DAYS * DAY_SECONDS);
  if (error || !data?.signedUrl) throw new Error('Fichier introuvable.');
  return { kind: 'link', url: data.signedUrl, validDays: DIFFUSION_LINK_VALID_DAYS };
}

/** Envoie le message : boîte par défaut de la personne si elle peut envoyer, sinon SMTP du cabinet. */
export async function sendDiffusionMail(
  supabaseAdmin: any, args: { tenantId: string; userId: string; to: string; subject: string; text: string; html: string; file: DiffusionFile },
): Promise<{ via: string }> {
  const attachments = args.file.kind === 'attachment' ? [{ filename: args.file.filename, content: args.file.content, contentType: args.file.contentType }] : undefined;
  const { data: account } = await tenantScopedFrom(supabaseAdmin, args.tenantId, 'email_connections')
    .select('*').eq('user_id', args.userId).eq('is_default', true).maybeSingle();
  if (account) {
    try {
      await sendViaAccount(supabaseAdmin, account, { to: args.to, subject: args.subject, text: args.text, html: args.html, attachments });
      return { via: account.provider };
    } catch (err: any) {
      console.warn('[diffusion] envoi via le compte par défaut impossible, repli SMTP du cabinet :', err?.message);
    }
  }
  const { data: settings } = await supabaseAdmin.from('settings').select('*').eq('tenant_id', args.tenantId).maybeSingle();
  const host = settings?.smtp_host || process.env.SMTP_HOST;
  const port = settings?.smtp_port || process.env.SMTP_PORT || '587';
  const user = settings?.smtp_user || process.env.SMTP_USER;
  const pass = settings?.smtp_pass || process.env.SMTP_PASS;
  if (!host || !user || !pass) throw new Error('Configuration SMTP manquante.');
  const sender = await resolveEmailSender(supabaseAdmin, { tenantId: args.tenantId, userId: args.userId, settings });
  await nodemailer.createTransport({ host, port: parseInt(String(port)), secure: String(port) === '465', auth: { user, pass } }).sendMail({
    from: sender.from, cc: sender.cc, replyTo: sender.replyTo, to: args.to, subject: args.subject, text: args.text, html: args.html, attachments,
  });
  return { via: 'smtp' };
}
