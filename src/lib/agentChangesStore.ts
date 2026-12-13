// Magasin partagé des modifications faites par les agents (CCTP, DPGF) et encore à valider.
// Même principe que agentPendingStore.ts : une seule relecture réseau, démarrée au premier
// abonné, arrêtée au dernier. `refreshChanges()` se rappelle après chaque réponse d'un agent
// pour que le toast arrive tout de suite plutôt qu'à la prochaine relecture.
import { apiFetch } from './api';
import { EMPTY_CHANGES, PENDING_POLL_MS, type ChangesSnapshot } from './agentPending';

type Listener = () => void;

let snapshot: ChangesSnapshot = EMPTY_CHANGES;
const listeners = new Set<Listener>();
let timer: ReturnType<typeof setInterval> | null = null;
let inflight: Promise<void> | null = null;

const hasDocument = (): boolean => typeof document !== 'undefined';

function publish(next: ChangesSnapshot): void {
  snapshot = next;
  listeners.forEach(listener => listener());
}

export function getChangesSnapshot(): ChangesSnapshot {
  return snapshot;
}

export function refreshChanges(): Promise<void> {
  if (inflight) return inflight;
  inflight = apiFetch<{ change_count: number; truncated?: boolean; items: ChangesSnapshot['items'] }>('/api/agent-changes/pending')
    .then(data => {
      publish({
        count: Number(data.change_count) || 0,
        truncated: !!data.truncated,
        items: Array.isArray(data.items) ? data.items : [],
        loaded: true,
      });
    })
    // Hors ligne, ou instance sans la table : on garde l'état précédent, sans bruit.
    .catch(() => { /* rien */ })
    .finally(() => { inflight = null; });
  return inflight;
}

/** Retire tout de suite une modification traitée, sans attendre la relecture. */
export function removeChange(id: string): void {
  if (!snapshot.items.some(item => item.id === id)) return;
  publish({ ...snapshot, items: snapshot.items.filter(item => item.id !== id), count: Math.max(0, snapshot.count - 1) });
}

function onVisibility(): void {
  if (document.visibilityState === 'visible') void refreshChanges();
}

function start(): void {
  void refreshChanges();
  timer = setInterval(() => {
    if (!hasDocument() || document.visibilityState === 'visible') void refreshChanges();
  }, PENDING_POLL_MS);
  if (hasDocument()) document.addEventListener('visibilitychange', onVisibility);
}

function stop(): void {
  if (timer) clearInterval(timer);
  timer = null;
  if (hasDocument()) document.removeEventListener('visibilitychange', onVisibility);
}

export function subscribeChanges(listener: Listener): () => void {
  listeners.add(listener);
  if (listeners.size === 1) start();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) stop();
  };
}

export async function validateChange(id: string): Promise<void> {
  await apiFetch(`/api/agent-changes/${encodeURIComponent(id)}/validate`, { method: 'POST' });
  removeChange(id);
}

export async function revertChange(id: string): Promise<void> {
  await apiFetch(`/api/agent-changes/${encodeURIComponent(id)}/revert`, { method: 'POST' });
  removeChange(id);
}

/** Pour les tests uniquement. */
export function resetChangesStoreForTests(): void {
  stop();
  listeners.clear();
  snapshot = EMPTY_CHANGES;
  inflight = null;
}
