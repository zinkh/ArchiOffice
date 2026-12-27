// Discussions ouvertes avec les agents, partagées par la page de chat, le panneau flottant et la
// colonne d'historique.
//
// Chaque discussion possède ses messages, sa question en attente, son brouillon et ses pièces
// jointes. Une réponse est rangée par l'identifiant de SA discussion, jamais dans « celle qui est
// affichée » : on peut donc changer de discussion, d'agent ou d'écran pendant qu'un agent travaille,
// et laisser plusieurs agents (ou plusieurs discussions du même agent) travailler en même temps.
// L'état vit hors des composants : démonter un écran n'interrompt pas une demande.
import { useEffect, useSyncExternalStore } from 'react';
import { apiFetch } from '@/src/lib/api';
import { refreshChanges } from '@/src/lib/agentChangesStore';
import type { AgentConsultation } from './ChatRequestStatus.js';
import type { AgentArtifact, AgentChatResponse, AgentMessage } from '../types.js';

export type ChatMessage = AgentMessage & { artifact?: AgentArtifact; consulted?: AgentConsultation[] };
export interface ChatDoc { id: string; name: string; phase?: string }

/** 'cancelled', 'timeout', 'enterprise', 'tokens' et 'generic' sont traduits à l'écran ; le reste est affiché tel quel. */
export type ChatErrorCode = string;

export interface ChatThread {
  id: string;
  agentId: string;
  /** Connu dès le premier envoi : sert à annoncer la réponse hors de l'écran de chat. */
  agentName: string | null;
  messages: ChatMessage[];
  /** Question envoyée dont on attend la réponse. */
  pending: { message: ChatMessage; startedAt: number } | null;
  error: ChatErrorCode | null;
  draft: string;
  docs: ChatDoc[];
  /** Issue arrivée pendant que la discussion n'était pas affichée. */
  unread: 'reply' | 'failed' | null;
}

interface Snapshot {
  threads: ReadonlyMap<string, ChatThread>;
  balance: number | null;
}

// Filet de sécurité au-dessus du délai du serveur (100 s par appel au modèle, AGENT_CHAT_TIMEOUT_MS) :
// un échange avec plusieurs outils peut légitimement dépasser ces 100 s.
const HARD_TIMEOUT_MS = 130_000;

let snapshot: Snapshot = { threads: new Map(), balance: null };
const listeners = new Set<() => void>();
const viewers = new Map<string, number>();
const requests = new Map<string, { controller: AbortController; reason: 'user' | 'timeout' | null }>();
// Numéro d'ordre des messages ajoutés ici : une lecture du serveur partie avant eux ne les efface pas.
// Infini pour un échange que le serveur n'a pas enregistré (agent resté sans réponse) : il reste affiché.
let appendSequence = 0;
const appendedAt = new Map<string, number>();

function publish(next: Partial<Snapshot>): void {
  snapshot = { ...snapshot, ...next };
  listeners.forEach(listener => listener());
}

/** Une discussion oubliée (déconnexion, changement de cabinet) n'est jamais recréée par une réponse tardive. */
function patchThread(id: string, patch: (thread: ChatThread) => Partial<ChatThread>): void {
  const thread = snapshot.threads.get(id);
  if (!thread) return;
  const threads = new Map(snapshot.threads);
  threads.set(id, { ...thread, ...patch(thread) });
  publish({ threads });
}

// ── Brouillons ───────────────────────────────────────────────────────────────
// Un message en cours d'écriture survit à une demande bloquée, à la fermeture du panneau et au
// rechargement de la page. Un brouillon par discussion : celui de l'une n'apparaît pas dans l'autre.

const DRAFT_PREFIX = 'agent_chat_draft_';
const draftKey = (id: string): string => DRAFT_PREFIX + id;

function readStoredDraft(id: string): string {
  try { return localStorage.getItem(draftKey(id)) ?? ''; } catch { return ''; }
}

function storeDraft(id: string, value: string): void {
  try {
    if (value) localStorage.setItem(draftKey(id), value);
    else localStorage.removeItem(draftKey(id));
  } catch { /* stockage indisponible (navigation privée, quota) : le brouillon ne survivra pas au rechargement */ }
}

export function setDraft(id: string, next: string | ((current: string) => string)): void {
  const thread = snapshot.threads.get(id);
  if (!thread) return;
  const draft = typeof next === 'function' ? next(thread.draft) : next;
  storeDraft(id, draft);
  patchThread(id, () => ({ draft }));
}

// ── Pièces jointes, erreurs, crédits ─────────────────────────────────────────

export function attachDocs(id: string, docs: ChatDoc[]): void {
  patchThread(id, thread => {
    const byId = new Map(thread.docs.map(doc => [doc.id, doc]));
    docs.forEach(doc => { if (!byId.has(doc.id)) byId.set(doc.id, doc); });
    return { docs: [...byId.values()] };
  });
}

export function detachDoc(id: string, docId: string): void {
  patchThread(id, thread => ({ docs: thread.docs.filter(doc => doc.id !== docId) }));
}

export function setThreadError(id: string, error: ChatErrorCode | null): void {
  patchThread(id, () => ({ error }));
}

export function setBalance(balance: number | null): void {
  publish({ balance });
}

// ── Lecture ──────────────────────────────────────────────────────────────────

/** À prendre AVANT de demander une discussion au serveur, puis à rendre à `receiveThread`. */
export function beginRead(): number {
  return appendSequence;
}

/** Range une discussion lue au serveur, sans perdre ce qui est arrivé pendant la lecture. */
export function receiveThread(id: string, agentId: string, serverMessages: ChatMessage[], readFrom: number): void {
  const existing = snapshot.threads.get(id);
  const local = new Map((existing?.messages ?? []).map(message => [message.id, message]));
  const known = new Set(serverMessages.map(message => message.id));
  // La version locale garde le document produit et les collègues consultés, que le serveur n'enregistre pas.
  const messages = serverMessages.map(message => local.get(message.id) ?? message);
  for (const message of local.values()) {
    if (!known.has(message.id) && (appendedAt.get(message.id) ?? 0) > readFrom) messages.push(message);
  }
  const threads = new Map(snapshot.threads);
  threads.set(id, existing ? { ...existing, messages } : {
    id, agentId, agentName: null, messages, pending: null, error: null, draft: readStoredDraft(id), docs: [], unread: null,
  });
  publish({ threads });
}

// ── Envoi ────────────────────────────────────────────────────────────────────

function errorCodeOf(error: any, reason: 'user' | 'timeout' | null): ChatErrorCode {
  const text: string = error?.message ?? '';
  const code: string = error?.code ?? '';
  if (error?.name === 'AbortError') return reason === 'user' ? 'cancelled' : 'timeout';
  if (code === 'AGENT_TIMEOUT' || error?.status === 504) return 'timeout';
  if (code === 'ENTERPRISE_REQUIRED' || text.includes('Enterprise')) return 'enterprise';
  if (code === 'NO_TOKENS' || text.includes('token')) return 'tokens';
  return text || 'generic';
}

function localMessage(thread: ChatThread, role: ChatMessage['role'], content: string, id: string): ChatMessage {
  return { id, conversation_id: thread.id, tenant_id: '', role, content, created_at: new Date().toISOString() };
}

/**
 * Envoie une question dans une discussion. Une seule question à la fois par discussion ; les autres
 * discussions ne sont pas bloquées. `quickReply` : réponse toute faite, qui ne touche pas au brouillon.
 */
export async function sendInThread(id: string, options: { quickReply?: string; projectId?: string; agentName?: string } = {}): Promise<void> {
  const thread = snapshot.threads.get(id);
  if (!thread || thread.pending) return;
  const fromDraft = options.quickReply === undefined;
  const text = (fromDraft ? thread.draft : options.quickReply!).trim();
  if (!text) return;

  const docs = thread.docs;
  const question = localMessage(thread, 'user',
    text + (docs.length > 0 ? `\n\n📎 Documents joints : ${docs.map(doc => doc.name).join(', ')}` : ''), crypto.randomUUID());
  // Le brouillon enregistré n'est effacé qu'à la réponse : la question se retrouve si l'onglet se ferme.
  patchThread(id, current => ({
    pending: { message: question, startedAt: Date.now() }, error: null, unread: null, docs: [],
    agentName: options.agentName ?? current.agentName, draft: fromDraft ? '' : current.draft,
  }));

  const request = { controller: new AbortController(), reason: null as 'user' | 'timeout' | null };
  requests.set(id, request);
  const timer = setTimeout(() => { request.reason = 'timeout'; request.controller.abort(); }, HARD_TIMEOUT_MS);
  try {
    const res = await apiFetch<AgentChatResponse>(`/api/agents/${encodeURIComponent(thread.agentId)}/chat`, {
      method: 'POST',
      body: JSON.stringify({
        message: text, conversation_id: id, document_ids: docs.map(doc => doc.id), active_project_id: options.projectId,
      }),
      signal: request.controller.signal,
    });
    const exchange: ChatMessage[] = [
      { ...question, id: res.user_message_id ?? question.id },
      { ...localMessage(thread, 'assistant', res.reply, res.assistant_message_id ?? crypto.randomUUID()), artifact: res.artifact, consulted: res.consulted },
    ];
    appendSequence++;
    const order = res.assistant_message_id ? appendSequence : Number.POSITIVE_INFINITY;
    exchange.forEach(message => appendedAt.set(message.id, order));
    const ids = new Set(exchange.map(message => message.id));
    if (fromDraft && snapshot.threads.has(id)) storeDraft(id, snapshot.threads.get(id)!.draft);
    patchThread(id, current => ({
      messages: [...current.messages.filter(message => !ids.has(message.id)), ...exchange],
      pending: null, unread: viewers.has(id) ? null : 'reply',
    }));
    if (res.remaining_balance !== undefined) setBalance(res.remaining_balance);
    // L'agent a peut-être écrit dans le CCTP ou le DPGF : le toast de validation arrive tout de suite.
    void refreshChanges();
  } catch (error: any) {
    // Rien n'est perdu : la question et ses pièces jointes reviennent dans LEUR discussion.
    const code = errorCodeOf(error, request.reason);
    if (fromDraft && snapshot.threads.has(id)) setDraft(id, current => current || text);
    attachDocs(id, docs);
    patchThread(id, () => ({ pending: null, error: code, unread: viewers.has(id) || code === 'cancelled' ? null : 'failed' }));
  } finally {
    clearTimeout(timer);
    if (requests.get(id) === request) requests.delete(id);
  }
}

export function stopThread(id: string): void {
  const request = requests.get(id);
  if (!request) return;
  request.reason = 'user';
  request.controller.abort();
}

/** Discussions où un agent travaille : le serveur ne doit pas les prendre pour des discussions vides. */
export function activeThreadIds(): string[] {
  return [...snapshot.threads.values()].filter(thread => thread.pending).map(thread => thread.id);
}

/** Discussions où un message ou des pièces jointes attendent d'être envoyés, y compris avant un rechargement. */
export function unsentThreadIds(): string[] {
  const ids = [...snapshot.threads.values()].filter(thread => thread.draft || thread.docs.length > 0).map(thread => thread.id);
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(DRAFT_PREFIX)) ids.push(key.slice(DRAFT_PREFIX.length));
    }
  } catch { /* stockage indisponible : seules les discussions en mémoire comptent */ }
  return [...new Set(ids)];
}

/** Déconnexion, changement de cabinet, tests : plus rien de la personne précédente ne reste en mémoire. */
export function resetChatThreads(): void {
  requests.clear();
  viewers.clear();
  appendedAt.clear();
  publish({ threads: new Map(), balance: null });
}

// ── Accès depuis React ───────────────────────────────────────────────────────

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
const getSnapshot = (): Snapshot => snapshot;

export function useChatThreads(): Snapshot {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/** Rend la main au champ de saisie après une réponse, sauf si la personne s'est mise à autre chose. */
export function refocusComposer(field: { current: HTMLTextAreaElement | null }): void {
  setTimeout(() => {
    // Page déjà fermée (fin de test, déchargement) : il n'y a plus de champ à cibler.
    if (typeof document === 'undefined') return;
    if (document.activeElement === document.body) field.current?.focus();
  }, 50);
}

/** Déclare une discussion affichée : elle est lue, et ses réponses n'ont pas à être annoncées ailleurs. */
export function useViewedThread(id: string | null): void {
  useEffect(() => {
    if (!id) return;
    viewers.set(id, (viewers.get(id) ?? 0) + 1);
    if (snapshot.threads.get(id)?.unread) patchThread(id, () => ({ unread: null }));
    return () => {
      const left = (viewers.get(id) ?? 1) - 1;
      if (left > 0) viewers.set(id, left);
      else viewers.delete(id);
    };
  }, [id]);
}
