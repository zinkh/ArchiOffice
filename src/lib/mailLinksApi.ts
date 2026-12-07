// Rattachement d'un message à un dossier du cabinet (email_links), côté écran.
import { apiFetch } from './api';
import type { MailProvider } from '../hooks/useMailAccounts';

export type MailLinkLocalType = 'project' | 'proposal' | 'tender' | 'contact' | 'task';

export interface MailMessageLink {
  id: string;
  local_type: MailLinkLocalType;
  local_id: string;
  label: string;
  /** `thread` : rattachement d'un autre message de la même conversation. */
  via: 'message' | 'thread';
}

export interface MailLinkTarget {
  provider: MailProvider;
  accountId: string;
  externalMessageId: string;
  threadId?: string | null;
  subject?: string | null;
  snippet?: string | null;
  from?: string | null;
  to?: string | null;
  date?: string | null;
}

export interface MailLinkResult {
  external_message_id: string;
  filing?: { status: 'filed' | 'failed' | 'skipped'; folder?: string; error?: string };
}

export async function fetchMessageLinks(target: Pick<MailLinkTarget, 'accountId' | 'externalMessageId' | 'threadId'>): Promise<MailMessageLink[]> {
  const params = new URLSearchParams({ connection_id: target.accountId, external_message_id: target.externalMessageId });
  if (target.threadId) params.set('thread_id', target.threadId);
  const res = await apiFetch<{ links: MailMessageLink[] }>(`/api/mail/links/message?${params}`);
  return res.links || [];
}

/** Rattache le message ; pour une affaire, le serveur le classe aussi dans sa boîte (nouvel id rendu). */
export function linkMessage(target: MailLinkTarget, localType: MailLinkLocalType, localId: string): Promise<MailLinkResult> {
  return apiFetch<MailLinkResult>('/api/mail/links', {
    method: 'POST',
    body: JSON.stringify({
      provider: target.provider,
      connection_id: target.accountId,
      local_type: localType,
      local_id: localId,
      external_message_id: target.externalMessageId,
      external_thread_id: target.threadId || null,
      subject: target.subject || null,
      snippet: target.snippet || null,
      from_address: target.from || null,
      to_addresses: target.to || null,
      message_date: target.date ? new Date(target.date).toISOString() : null,
    }),
  });
}

export function unlinkMessage(linkId: string): Promise<unknown> {
  return apiFetch(`/api/mail/links/${encodeURIComponent(linkId)}`, { method: 'DELETE' });
}
