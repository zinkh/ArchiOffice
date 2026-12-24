// Création de brouillons — pendant volontairement plus prudent de
// server/mailSend.ts's sendViaAccount() : rien ne part jamais du cabinet,
// le message atterrit dans le dossier Brouillons de la boîte connectée et
// c'est l'architecte qui le relit et l'envoie lui-même depuis Gmail/Outlook/
// son client IMAP. Introduit pour l'outil create_draft (mailTools.ts),
// utilisable sans la capacité d'envoi (mail_send_enabled) — composer un
// brouillon n'expose rien à l'extérieur du cabinet tant qu'un humain ne l'a
// pas explicitement envoyé.
//
// IMAP n'a pas d'API "créer un brouillon" comme Gmail/Outlook : il faut
// composer soi-même le message brut (MailComposer, comme pour Gmail),
// trouver le dossier Brouillons — reconnu par son attribut SPECIAL-USE
// (\Drafts) quand le serveur l'annonce, sinon par son nom usuel, le serveur
// n'ayant pas tous la même langue/convention — puis l'y ajouter par la
// commande APPEND avec le drapeau \Draft. server/routes/imapMailSync.ts
// n'avait jusqu'ici besoin que de LIRE une boîte IMAP ; ImapFlow (déjà une
// dépendance, déjà utilisée là) sait aussi faire cet APPEND.
import MailComposer from 'nodemailer/lib/mail-composer';
import { ImapFlow } from 'imapflow';
import { getGmailAccessToken, getOutlookAccessToken } from './mailOAuthTokens';
import { decryptSecret } from './secretsCrypto';
import type { MailAccountRow } from './mailAccounts';
import { fetchGmailFullMessage, fetchOutlookFullMessage, fetchImapFullMessage } from './mailFullMessage';
import type { SafeEmailAttachment } from './emailAttachments';
import { corpsMail, corpsReponseOutlook } from './mailCorps';
import { mailHtmlEnTexte } from '../src/lib/mailTexteHtml';

const IMAP_CONNECT_TIMEOUT_MS = 10000;
// Même principe que imapMailSync.ts's withHardTimeout — un backstop distinct
// de connectionTimeout d'ImapFlow, qui ne couvre que la phase de connexion :
// une poignée de main TCP silencieusement perdue peut laisser une opération
// suivante (list, append) bloquée bien au-delà.
function withImapTimeout<T>(client: ImapFlow, promise: Promise<T>, ms = 15000): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      try { client.close(); } catch { /* déjà fermé / jamais ouvert */ }
      reject(Object.assign(new Error('Délai dépassé : le serveur IMAP ne répond pas.'), { code: 'HARD_TIMEOUT' }));
    }, ms);
    promise.then(v => { clearTimeout(timer); resolve(v); }, e => { clearTimeout(timer); reject(e); });
  });
}

// Repli sur les noms usuels quand le serveur n'annonce pas l'extension
// SPECIAL-USE (RFC 6154) — tous ne le font pas.
const DRAFTS_NAME_FALLBACK = /^(drafts|brouillons|inbox\.drafts|inbox\/drafts)$/i;

export interface CreateDraftParams {
  to: string;
  cc?: string;
  subject: string;
  text?: string;
  /** Corps enrichi ; absent, il est composé depuis `text` (server/mailCorps.ts). */
  html?: string;
  /** Pièces jointes déjà réduites à des octets (sanitizeEmailAttachments). */
  attachments?: SafeEmailAttachment[];
  /** Réponse : Message-ID du message d'origine (In-Reply-To et References). */
  inReplyTo?: string | null;
  references?: string | null;
  /** Gmail : fil de discussion où ranger le brouillon. */
  threadId?: string | null;
  /** Outlook : message auquel on répond, le brouillon est créé dans sa conversation (createReply). */
  replyToMessageId?: string | null;
}

export interface CreateDraftResult {
  id: string | null;
}

/** Message brut RFC 822 (Gmail, IMAP), pièces jointes et en-têtes de réponse compris. */
function compileDraft(from: string | undefined, params: CreateDraftParams): Promise<Buffer> {
  const { to, cc, subject, attachments, inReplyTo, references } = params;
  const composer = new MailComposer({
    from,
    to, cc: cc || undefined, subject, ...corpsMail(params),
    inReplyTo: inReplyTo || undefined,
    references: references || inReplyTo || undefined,
    attachments: attachments?.length
      ? attachments.map(a => ({ filename: a.filename, content: a.content, contentType: a.contentType }))
      : undefined,
  });
  return new Promise((resolve, reject) => {
    composer.compile().build((err: any, msg: Buffer) => (err ? reject(err) : resolve(msg)));
  });
}

// Graph refuse une pièce jointe de plus de 3 Mo dans un simple POST : au-delà,
// une session de téléversement par morceaux (multiples de 320 Kio) est exigée.
/** Adresses séparées par des virgules ou des points-virgules, au format Graph. */
function outlookRecipients(v?: string | null): Array<{ emailAddress: { address: string } }> {
  return String(v || '').split(/[,;]/).map(a => a.trim()).filter(Boolean).map(address => ({ emailAddress: { address } }));
}

/** Brouillon de réponse Outlook : destinataires, objet et corps de la fenêtre de rédaction, au-dessus de la citation d'origine. */
async function patchOutlookReply(accessToken: string, brouillon: any, params: CreateDraftParams): Promise<void> {
  const messageId: string = brouillon.id;
  const body = await corpsReponseOutlook(accessToken, brouillon, corpsMail(params).html);
  const patch: Record<string, unknown> = { body, toRecipients: outlookRecipients(params.to), ccRecipients: outlookRecipients(params.cc) };
  if (params.subject && params.subject.trim()) patch.subject = params.subject.trim();
  const resp = await fetch(`https://graph.microsoft.com/v1.0/me/messages/${encodeURIComponent(messageId)}`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (!resp.ok) {
    const data: any = await resp.json().catch(() => ({}));
    throw new Error(data.error?.message || 'Échec de la mise à jour du brouillon Outlook');
  }
}

const OUTLOOK_INLINE_ATTACHMENT_MAX = 3 * 1024 * 1024;
const OUTLOOK_UPLOAD_CHUNK = 320 * 1024 * 10;

async function addOutlookAttachments(accessToken: string, messageId: string, attachments: SafeEmailAttachment[] | undefined): Promise<void> {
  const base = `https://graph.microsoft.com/v1.0/me/messages/${encodeURIComponent(messageId)}/attachments`;
  for (const a of attachments || []) {
    if (a.content.length <= OUTLOOK_INLINE_ATTACHMENT_MAX) {
      const resp = await fetch(base, {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          '@odata.type': '#microsoft.graph.fileAttachment',
          name: a.filename,
          contentType: a.contentType || 'application/octet-stream',
          contentBytes: a.content.toString('base64'),
        }),
      });
      if (!resp.ok) {
        const data: any = await resp.json().catch(() => ({}));
        throw new Error(data.error?.message || `Échec de l'ajout de la pièce jointe ${a.filename}`);
      }
      continue;
    }
    const sessionResp = await fetch(`${base}/createUploadSession`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ AttachmentItem: { attachmentType: 'file', name: a.filename, size: a.content.length, contentType: a.contentType || 'application/octet-stream' } }),
    });
    const session: any = await sessionResp.json().catch(() => ({}));
    if (!sessionResp.ok || !session.uploadUrl) throw new Error(session.error?.message || `Échec de l'ajout de la pièce jointe ${a.filename}`);
    for (let start = 0; start < a.content.length; start += OUTLOOK_UPLOAD_CHUNK) {
      const chunk = a.content.subarray(start, Math.min(start + OUTLOOK_UPLOAD_CHUNK, a.content.length));
      // L'adresse de la session porte sa propre autorisation : pas d'en-tête Authorization ici.
      const put = await fetch(session.uploadUrl, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/octet-stream',
          'Content-Length': String(chunk.length),
          'Content-Range': `bytes ${start}-${start + chunk.length - 1}/${a.content.length}`,
        },
        body: chunk as Buffer<ArrayBuffer>,
      });
      if (!put.ok) throw new Error(`Échec du téléversement de la pièce jointe ${a.filename}`);
    }
  }
}

export async function createDraftViaAccount(supabaseAdmin: any, account: MailAccountRow, params: CreateDraftParams): Promise<CreateDraftResult> {
  const { to, cc, subject } = params;

  if (account.provider === 'google') {
    const message = await compileDraft(account.external_account_email || undefined, params);
    const accessToken = await getGmailAccessToken(account);
    const resp = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/drafts', {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: { raw: message.toString('base64url'), ...(params.threadId ? { threadId: params.threadId } : {}) } }),
    });
    const data: any = await resp.json();
    if (!resp.ok) throw new Error(data.error?.message || "Échec de la création du brouillon Gmail");
    return { id: data.id ?? null };
  }

  if (account.provider === 'microsoft') {
    // POST direct sur la collection /me/messages : Microsoft Graph le crée
    // à l'état de brouillon par construction — /sendMail est l'action
    // distincte qui, elle, expédie réellement (voir mailSend.ts).
    const accessToken = await getOutlookAccessToken(supabaseAdmin, account);
    let data: any;
    if (params.replyToMessageId) {
      // Réponse : createReply range le brouillon dans la conversation d'origine
      // et y cite le message, comme le fait la réponse native à l'envoi.
      const resp = await fetch(`https://graph.microsoft.com/v1.0/me/messages/${encodeURIComponent(params.replyToMessageId)}/createReply`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: '{}',
      });
      data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data.error?.message || "Échec de la création du brouillon Outlook");
      // createReply reprend les destinataires et l'objet d'origine : on y applique ceux de la
      // fenêtre (À, Cc vidé compris, objet) et le corps enrichi, posé au-dessus de la citation.
      if (data.id) await patchOutlookReply(accessToken, data, params);
    } else {
      const toRecipients = String(to).split(',').map(a => ({ emailAddress: { address: a.trim() } })).filter(r => r.emailAddress.address);
      const ccRecipients = cc ? String(cc).split(',').map(a => ({ emailAddress: { address: a.trim() } })).filter(r => r.emailAddress.address) : undefined;
      const resp = await fetch('https://graph.microsoft.com/v1.0/me/messages', {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ subject, body: { contentType: 'HTML', content: corpsMail(params).html }, toRecipients, ccRecipients }),
      });
      data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data.error?.message || "Échec de la création du brouillon Outlook");
    }
    if (data.id) await addOutlookAttachments(accessToken, data.id, params.attachments);
    return { id: data.id ?? null };
  }

  if (account.provider === 'infomaniak') {
    const message = await compileDraft(account.external_account_email || account.imap_username, params);

    const client = new ImapFlow({
      host: account.imap_host,
      port: account.imap_port,
      secure: true,
      auth: { user: account.imap_username, pass: decryptSecret(account.imap_password_encrypted) },
      logger: false,
      connectionTimeout: IMAP_CONNECT_TIMEOUT_MS,
    });
    try {
      await withImapTimeout(client, client.connect());
      const mailboxes = await withImapTimeout(client, client.list());
      const draftsBox = mailboxes.find(m => (m.specialUse || '').toLowerCase() === '\\drafts')
        || mailboxes.find(m => DRAFTS_NAME_FALLBACK.test(m.path));
      if (!draftsBox) {
        throw new Error("Dossier Brouillons introuvable sur ce compte IMAP.");
      }
      const appended = await withImapTimeout(client, client.append(draftsBox.path, message, ['\\Draft']));
      // L'uid n'est connu que si le serveur annonce UIDPLUS ; sans lui, le brouillon
      // existe bien mais ne pourra être remplacé qu'après l'avoir rouvert depuis Brouillons.
      const uid = appended && typeof appended === 'object' ? (appended as any).uid : undefined;
      return { id: uid ? String(uid) : null };
    } finally {
      try { await client.logout(); } catch { /* connexion déjà fermée, ou coupée par le hard timeout */ }
    }
  }

  throw new Error("Fournisseur de messagerie inconnu.");
}

// ── Lecture et modification des brouillons ──────────────────────────────────
// Un brouillon vit dans la boîte du fournisseur : on le relit et on le réécrit
// là où il est, sans jamais le copier en base. Gmail et Outlook le modifient
// en place (PUT drafts/{id}, PATCH messages/{id}) ; IMAP n'a pas de mise à
// jour de message, donc le brouillon est réécrit (APPEND) puis l'ancien
// supprimé, et son identifiant (uid) change.

export interface DraftSummary {
  id: string;
  to: string;
  subject: string;
  snippet: string;
  date: string | null;
}

export interface DraftContent {
  id: string;
  to: string;
  cc: string;
  subject: string;
  text: string;
  /** Corps enrichi, assaini ; null si le brouillon n'a que du texte. */
  html: string | null;
  /** Pièces jointes déjà présentes (noms seulement) : un PUT Gmail ou IMAP les réécrirait sans elles. */
  attachments: Array<{ filename: string; size?: number }>;
}

function toContent(m: { id: string; to: string; cc: string; subject: string; bodyText: string | null; bodyHtml: string | null; attachments?: Array<{ filename?: string; size?: number }> }): DraftContent {
  return {
    id: m.id, to: m.to, cc: m.cc, subject: m.subject,
    text: m.bodyText ?? (m.bodyHtml ? mailHtmlEnTexte(m.bodyHtml) : ''),
    html: m.bodyHtml,
    attachments: (m.attachments || []).map(a => ({ filename: String(a.filename || 'piece-jointe'), ...(typeof a.size === 'number' ? { size: a.size } : {}) })),
  };
}

const DRAFT_LIST_LIMIT = 20;

async function withDraftsImapClient<T>(account: MailAccountRow, fn: (client: ImapFlow, draftsPath: string) => Promise<T>): Promise<T> {
  const client = new ImapFlow({
    host: account.imap_host,
    port: account.imap_port,
    secure: true,
    auth: { user: account.imap_username, pass: decryptSecret(account.imap_password_encrypted) },
    logger: false,
    connectionTimeout: IMAP_CONNECT_TIMEOUT_MS,
  });
  try {
    await withImapTimeout(client, client.connect());
    const mailboxes = await withImapTimeout(client, client.list());
    const draftsBox = mailboxes.find(m => (m.specialUse || '').toLowerCase() === '\\drafts')
      || mailboxes.find(m => DRAFTS_NAME_FALLBACK.test(m.path));
    if (!draftsBox) throw new Error("Dossier Brouillons introuvable sur ce compte IMAP.");
    return await fn(client, draftsBox.path);
  } finally {
    try { await client.logout(); } catch { /* connexion déjà fermée, ou coupée par le hard timeout */ }
  }
}

export async function listDraftsViaAccount(supabaseAdmin: any, account: MailAccountRow): Promise<DraftSummary[]> {
  if (account.provider === 'google') {
    const accessToken = await getGmailAccessToken(account);
    const headers = { Authorization: `Bearer ${accessToken}` };
    const listResp = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/drafts?maxResults=${DRAFT_LIST_LIMIT}`, { headers });
    const list: any = await listResp.json();
    if (!listResp.ok) throw new Error(list.error?.message || 'Échec de la lecture des brouillons Gmail');
    const rows = await Promise.all((list.drafts || []).map(async (d: any) => {
      const url = `https://gmail.googleapis.com/gmail/v1/users/me/drafts/${d.id}?format=metadata&metadataHeaders=To&metadataHeaders=Subject&metadataHeaders=Date`;
      const r = await fetch(url, { headers });
      const data: any = await r.json().catch(() => ({}));
      if (!r.ok) return null;
      const h = (n: string) => data.message?.payload?.headers?.find((x: any) => x.name.toLowerCase() === n)?.value || '';
      return { id: d.id, to: h('to'), subject: h('subject'), snippet: data.message?.snippet || '', date: data.message?.internalDate ? new Date(Number(data.message.internalDate)).toISOString() : null } as DraftSummary;
    }));
    return rows.filter((r): r is DraftSummary => !!r);
  }

  if (account.provider === 'microsoft') {
    const accessToken = await getOutlookAccessToken(supabaseAdmin, account);
    const url = new URL('https://graph.microsoft.com/v1.0/me/mailFolders/drafts/messages');
    url.searchParams.set('$top', String(DRAFT_LIST_LIMIT));
    url.searchParams.set('$select', 'id,subject,toRecipients,bodyPreview,lastModifiedDateTime');
    url.searchParams.set('$orderby', 'lastModifiedDateTime desc');
    const resp = await fetch(url.toString(), { headers: { Authorization: `Bearer ${accessToken}` } });
    const data: any = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data.error?.message || 'Échec de la lecture des brouillons Outlook');
    return (data.value || []).map((m: any) => ({
      id: m.id,
      to: (m.toRecipients || []).map((r: any) => r.emailAddress?.address).filter(Boolean).join(', '),
      subject: m.subject || '',
      snippet: m.bodyPreview || '',
      date: m.lastModifiedDateTime || null,
    }));
  }

  if (account.provider === 'infomaniak') {
    return withDraftsImapClient(account, async (client, path) => {
      const lock = await client.getMailboxLock(path);
      try {
        const total = (client.mailbox && client.mailbox.exists) || 0;
        if (total === 0) return [];
        const from = Math.max(1, total - DRAFT_LIST_LIMIT + 1);
        const out: DraftSummary[] = [];
        for await (const msg of client.fetch(`${from}:*`, { envelope: true, uid: true })) {
          out.push({
            id: String(msg.uid),
            to: (msg.envelope?.to || []).map(a => a.address).filter(Boolean).join(', '),
            subject: msg.envelope?.subject || '',
            snippet: '',
            date: msg.envelope?.date ? new Date(msg.envelope.date).toISOString() : null,
          });
        }
        return out.reverse();
      } finally { lock.release(); }
    });
  }

  throw new Error('Fournisseur de messagerie inconnu.');
}

export async function getDraftViaAccount(supabaseAdmin: any, account: MailAccountRow, id: string): Promise<DraftContent> {
  if (account.provider === 'google') {
    const accessToken = await getGmailAccessToken(account);
    const resp = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/drafts/${encodeURIComponent(id)}?format=minimal`, { headers: { Authorization: `Bearer ${accessToken}` } });
    const data: any = await resp.json().catch(() => ({}));
    if (!resp.ok) throw Object.assign(new Error(data.error?.message || 'Brouillon introuvable'), { status: resp.status });
    return toContent({ ...(await fetchGmailFullMessage(accessToken, data.message.id)), id });
  }
  if (account.provider === 'microsoft') {
    const accessToken = await getOutlookAccessToken(supabaseAdmin, account);
    return toContent(await fetchOutlookFullMessage(accessToken, id));
  }
  if (account.provider === 'infomaniak') {
    const uid = parseInt(id, 10);
    if (!Number.isFinite(uid)) throw new Error('uid invalide');
    const path = await withDraftsImapClient(account, async (_c, p) => p);
    return toContent(await fetchImapFullMessage(account as any, path, uid));
  }
  throw new Error('Fournisseur de messagerie inconnu.');
}

export async function updateDraftViaAccount(supabaseAdmin: any, account: MailAccountRow, id: string, params: CreateDraftParams): Promise<CreateDraftResult> {
  const { to, cc, subject } = params;

  if (account.provider === 'google') {
    const composer = new MailComposer({ from: account.external_account_email || undefined, to, cc: cc || undefined, subject, ...corpsMail(params) });
    const message: Buffer = await new Promise((resolve, reject) => {
      composer.compile().build((err: any, msg: Buffer) => (err ? reject(err) : resolve(msg)));
    });
    const accessToken = await getGmailAccessToken(account);
    const resp = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/drafts/${encodeURIComponent(id)}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: { raw: message.toString('base64url') } }),
    });
    const data: any = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data.error?.message || 'Échec de la mise à jour du brouillon Gmail');
    return { id: data.id ?? id };
  }

  if (account.provider === 'microsoft') {
    const accessToken = await getOutlookAccessToken(supabaseAdmin, account);
    const recipients = (v?: string) => String(v || '').split(',').map(a => ({ emailAddress: { address: a.trim() } })).filter(r => r.emailAddress.address);
    const resp = await fetch(`https://graph.microsoft.com/v1.0/me/messages/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ subject, body: { contentType: 'HTML', content: corpsMail(params).html }, toRecipients: recipients(to), ccRecipients: recipients(cc) }),
    });
    const data: any = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data.error?.message || 'Échec de la mise à jour du brouillon Outlook');
    return { id: data.id ?? id };
  }

  if (account.provider === 'infomaniak') {
    const uid = parseInt(id, 10);
    if (!Number.isFinite(uid)) throw new Error('uid invalide');
    const composer = new MailComposer({ from: account.external_account_email || account.imap_username, to, cc: cc || undefined, subject, ...corpsMail(params) });
    const message: Buffer = await new Promise((resolve, reject) => {
      composer.compile().build((err: any, msg: Buffer) => (err ? reject(err) : resolve(msg)));
    });
    await withDraftsImapClient(account, async (client, path) => {
      // Écrire la nouvelle version AVANT de supprimer l'ancienne : un échec
      // entre les deux laisse un doublon, jamais un brouillon perdu.
      await withImapTimeout(client, client.append(path, message, ['\\Draft']));
      const lock = await client.getMailboxLock(path);
      try { await withImapTimeout(client, client.messageDelete(String(uid), { uid: true })); } finally { lock.release(); }
    });
    return { id: null };
  }

  throw new Error('Fournisseur de messagerie inconnu.');
}

// ── Brouillon enregistré depuis la fenêtre de rédaction ──────────────────────
// La fenêtre « Répondre » ou « Nouveau message » enregistre un brouillon COMPLET
// (pièces jointes comprises) puis peut le réenregistrer : la nouvelle version
// remplace alors l'ancienne. Gmail et Outlook la remplacent en place (le fil
// est conservé) ; IMAP écrit la nouvelle version puis supprime l'ancienne.
// Depuis la liste des messages, un brouillon Gmail est désigné par l'identifiant
// de son MESSAGE, pas par celui du brouillon : les deux sont acceptés.

async function resolveGmailDraft(accessToken: string, id: string): Promise<{ draftId: string; threadId: string | null; headers: Array<{ name: string; value: string }> }> {
  const headers = { Authorization: `Bearer ${accessToken}` };
  const meta = '?format=metadata&metadataHeaders=In-Reply-To&metadataHeaders=References';
  const direct = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/drafts/${encodeURIComponent(id)}${meta}`, { headers });
  if (direct.ok) {
    const d: any = await direct.json();
    return { draftId: d.id, threadId: d.message?.threadId ?? null, headers: d.message?.payload?.headers || [] };
  }
  let pageToken: string | undefined;
  for (let page = 0; page < 10; page++) {
    const url = new URL('https://gmail.googleapis.com/gmail/v1/users/me/drafts');
    url.searchParams.set('maxResults', '100');
    if (pageToken) url.searchParams.set('pageToken', pageToken);
    const resp = await fetch(url.toString(), { headers });
    const list: any = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(list.error?.message || 'Échec de la lecture des brouillons Gmail');
    const match = (list.drafts || []).find((d: any) => d.message?.id === id);
    if (match) {
      const r = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/drafts/${encodeURIComponent(match.id)}${meta}`, { headers });
      const d: any = await r.json().catch(() => ({}));
      return { draftId: match.id, threadId: d.message?.threadId ?? match.message?.threadId ?? null, headers: d.message?.payload?.headers || [] };
    }
    pageToken = list.nextPageToken;
    if (!pageToken) break;
  }
  throw Object.assign(new Error('Brouillon introuvable.'), { status: 404 });
}

/** Outlook : un message reçu ou envoyé n'est jamais réécrit ni supprimé par ces routes, seul un brouillon l'est. */
async function assertOutlookDraft(accessToken: string, id: string): Promise<void> {
  const resp = await fetch(`https://graph.microsoft.com/v1.0/me/messages/${encodeURIComponent(id)}?$select=isDraft`, { headers: { Authorization: `Bearer ${accessToken}` } });
  const data: any = await resp.json().catch(() => ({}));
  if (!resp.ok) throw Object.assign(new Error(data.error?.message || 'Brouillon introuvable.'), { status: resp.status === 404 ? 404 : 500 });
  if (data.isDraft !== true) throw Object.assign(new Error("Ce message n'est pas un brouillon."), { status: 400 });
}

const headerValue = (headers: Array<{ name: string; value: string }>, name: string): string | null =>
  headers.find(h => h.name.toLowerCase() === name.toLowerCase())?.value || null;

/** Remplace un brouillon par sa nouvelle version (pièces jointes comprises) et renvoie son identifiant. */
export async function replaceDraftViaAccount(supabaseAdmin: any, account: MailAccountRow, id: string, params: CreateDraftParams): Promise<CreateDraftResult> {
  const { to, cc, subject } = params;

  if (account.provider === 'google') {
    const accessToken = await getGmailAccessToken(account);
    const old = await resolveGmailDraft(accessToken, id);
    // Les en-têtes de réponse de l'ancienne version sont repris : le brouillon reste dans son fil.
    const message = await compileDraft(account.external_account_email || undefined, {
      ...params,
      inReplyTo: params.inReplyTo || headerValue(old.headers, 'In-Reply-To'),
      references: params.references || headerValue(old.headers, 'References'),
    });
    const threadId = params.threadId || old.threadId;
    const resp = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/drafts/${encodeURIComponent(old.draftId)}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: { raw: message.toString('base64url'), ...(threadId ? { threadId } : {}) } }),
    });
    const data: any = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data.error?.message || 'Échec de la mise à jour du brouillon Gmail');
    return { id: data.id ?? old.draftId };
  }

  if (account.provider === 'microsoft') {
    const accessToken = await getOutlookAccessToken(supabaseAdmin, account);
    const auth = { Authorization: `Bearer ${accessToken}` };
    const base = `https://graph.microsoft.com/v1.0/me/messages/${encodeURIComponent(id)}`;
    await assertOutlookDraft(accessToken, id);
    if (params.replyToMessageId) {
      // Réponse : réécrire le corps effacerait la citation du message d'origine que
      // createReply y a posée. On crée la nouvelle version par createReply (corps, citation,
      // destinataires, pièces jointes), puis on supprime l'ancienne : un échec entre les deux
      // laisse un doublon, jamais un brouillon perdu.
      const created = await createDraftViaAccount(supabaseAdmin, account, params);
      await fetch(base, { method: 'DELETE', headers: auth }).catch(() => undefined);
      return created;
    }
    const recipients = (v?: string) => String(v || '').split(',').map(a => ({ emailAddress: { address: a.trim() } })).filter(r => r.emailAddress.address);
    const resp = await fetch(base, {
      method: 'PATCH',
      headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ subject, body: { contentType: 'HTML', content: corpsMail(params).html }, toRecipients: recipients(to), ccRecipients: recipients(cc) }),
    });
    const data: any = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data.error?.message || 'Échec de la mise à jour du brouillon Outlook');
    // Les pièces jointes envoyées sont la liste complète : les anciennes sont retirées, puis toutes reposées.
    const listResp = await fetch(`${base}/attachments?$select=id,isInline`, { headers: auth });
    const list: any = await listResp.json().catch(() => ({}));
    if (!listResp.ok) throw new Error(list.error?.message || 'Échec de la lecture des pièces jointes du brouillon');
    for (const att of (list.value || []).filter((a: any) => !a.isInline)) {
      await fetch(`${base}/attachments/${encodeURIComponent(att.id)}`, { method: 'DELETE', headers: auth });
    }
    await addOutlookAttachments(accessToken, id, params.attachments);
    return { id: data.id ?? id };
  }

  if (account.provider === 'infomaniak') {
    const uid = parseInt(id, 10);
    if (!Number.isFinite(uid)) throw new Error('uid invalide');
    // Seul le dossier Brouillons est visé : rien d'autre de la boîte ne peut être réécrit ni supprimé ici.
    return withDraftsImapClient(account, async (client, path) => {
      let inReplyTo = params.inReplyTo || null;
      let references = params.references || null;
      if (!inReplyTo) {
        const lock = await client.getMailboxLock(path);
        try {
          const old = await withImapTimeout(client, client.fetchOne(String(uid), { headers: ['in-reply-to', 'references'] }, { uid: true }));
          const raw = old && old.headers ? old.headers.toString('utf8') : '';
          inReplyTo = raw.match(/^in-reply-to:\s*(.+)$/im)?.[1]?.trim() || null;
          references = references || raw.match(/^references:\s*(.+)$/im)?.[1]?.trim() || null;
        } finally { lock.release(); }
      }
      const message = await compileDraft(account.external_account_email || account.imap_username, { ...params, inReplyTo, references });
      // Écrire la nouvelle version AVANT de supprimer l'ancienne : un échec
      // entre les deux laisse un doublon, jamais un brouillon perdu.
      const appended = await withImapTimeout(client, client.append(path, message, ['\\Draft']));
      const lock = await client.getMailboxLock(path);
      try { await withImapTimeout(client, client.messageDelete(String(uid), { uid: true })); } finally { lock.release(); }
      const newUid = appended && typeof appended === 'object' ? (appended as any).uid : undefined;
      return { id: newUid ? String(newUid) : null };
    });
  }

  throw new Error('Fournisseur de messagerie inconnu.');
}

/** Supprime un brouillon (une fois envoyé, ou abandonné). */
export async function deleteDraftViaAccount(supabaseAdmin: any, account: MailAccountRow, id: string): Promise<void> {
  if (account.provider === 'google') {
    const accessToken = await getGmailAccessToken(account);
    const { draftId } = await resolveGmailDraft(accessToken, id);
    const resp = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/drafts/${encodeURIComponent(draftId)}`, {
      method: 'DELETE', headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!resp.ok && resp.status !== 404) {
      const data: any = await resp.json().catch(() => ({}));
      throw new Error(data.error?.message || 'Échec de la suppression du brouillon Gmail');
    }
    return;
  }
  if (account.provider === 'microsoft') {
    const accessToken = await getOutlookAccessToken(supabaseAdmin, account);
    await assertOutlookDraft(accessToken, id);
    const resp = await fetch(`https://graph.microsoft.com/v1.0/me/messages/${encodeURIComponent(id)}`, {
      method: 'DELETE', headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!resp.ok && resp.status !== 404) {
      const data: any = await resp.json().catch(() => ({}));
      throw new Error(data.error?.message || 'Échec de la suppression du brouillon Outlook');
    }
    return;
  }
  if (account.provider === 'infomaniak') {
    const uid = parseInt(id, 10);
    if (!Number.isFinite(uid)) throw new Error('uid invalide');
    await withDraftsImapClient(account, async (client, path) => {
      const lock = await client.getMailboxLock(path);
      try { await withImapTimeout(client, client.messageDelete(String(uid), { uid: true })); } finally { lock.release(); }
    });
    return;
  }
  throw new Error('Fournisseur de messagerie inconnu.');
}
