// Magasin partagé des missions d'agents à valider : UNE seule relecture réseau pour le
// badge des agents, le bandeau du tableau de bord et les toasts, quel que soit le
// nombre de composants montés. Démarre au premier abonné, s'arrête au dernier.
import { apiFetch } from './api';
import { EMPTY_PENDING, PENDING_POLL_MS, type PendingSnapshot } from './agentPending';

type Listener = () => void;

let snapshot: PendingSnapshot = EMPTY_PENDING;
const listeners = new Set<Listener>();
let timer: ReturnType<typeof setInterval> | null = null;
let inflight: Promise<void> | null = null;

const SUMMARY_KEY = 'archioffice:agentPending:lastSummaryAt';

function publish(next: PendingSnapshot): void {
  snapshot = next;
  listeners.forEach(listener => listener());
}

export function getPendingSnapshot(): PendingSnapshot {
  return snapshot;
}

/** Relit le serveur. Les appels simultanés partagent la même requête ; une erreur laisse l'état précédent. */
export function refreshPending(): Promise<void> {
  if (inflight) return inflight;
  inflight = apiFetch<{ review_count: number; truncated?: boolean; items: PendingSnapshot['items'] }>('/api/agent-missions/pending')
    .then(data => {
      publish({
        count: Number(data.review_count) || 0,
        truncated: !!data.truncated,
        items: Array.isArray(data.items) ? data.items : [],
        loaded: true,
      });
    })
    .catch(() => { /* hors ligne ou cabinet sans missions : on garde l'état précédent, sans bruit */ })
    .finally(() => { inflight = null; });
  return inflight;
}

/** Retire tout de suite une mission traitée (validée ou rejetée) sans attendre la prochaine relecture. */
export function removePending(id: string): void {
  if (!snapshot.items.some(item => item.id === id)) return;
  const items = snapshot.items.filter(item => item.id !== id);
  publish({ ...snapshot, items, count: Math.max(0, snapshot.count - 1) });
}

const hasDocument = (): boolean => typeof document !== 'undefined';

function onVisibility(): void {
  if (document.visibilityState === 'visible') void refreshPending();
}

function start(): void {
  void refreshPending();
  timer = setInterval(() => {
    if (!hasDocument() || document.visibilityState === 'visible') void refreshPending();
  }, PENDING_POLL_MS);
  if (hasDocument()) document.addEventListener('visibilitychange', onVisibility);
}

function stop(): void {
  if (timer) clearInterval(timer);
  timer = null;
  if (hasDocument()) document.removeEventListener('visibilitychange', onVisibility);
}

export function subscribePending(listener: Listener): () => void {
  listeners.add(listener);
  if (listeners.size === 1) start();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) stop();
  };
}

export function readLastSummaryAt(key: string = SUMMARY_KEY): number | null {
  try {
    const raw = window.localStorage.getItem(key);
    const value = raw ? Number(raw) : NaN;
    return Number.isFinite(value) ? value : null;
  } catch { return null; }
}

export function writeLastSummaryAt(at: number, key: string = SUMMARY_KEY): void {
  try { window.localStorage.setItem(key, String(at)); } catch { /* stockage indisponible : confort seulement */ }
}

/** Pour les tests uniquement. */
export function resetPendingStoreForTests(): void {
  stop();
  listeners.clear();
  snapshot = EMPTY_PENDING;
  inflight = null;
}
