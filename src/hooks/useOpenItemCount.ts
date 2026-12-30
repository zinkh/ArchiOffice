import { useEffect, useState } from 'react';
import { apiFetch } from '../lib/api';
import { API_WRITE_EVENT } from '../lib/apiWriteSignal';
import { touchesOpenItems, type OpenItemType } from '../lib/openItems';

/** Laisse passer la synchronisation des tâches du chantier, différée de 1,5 s (server/taskSync.ts). */
const RELOAD_DELAY_MS = 2000;

/**
 * Nombre d'éléments à résoudre d'une affaire. Relu après une écriture qui peut le changer et au retour sur la fenêtre.
 * `null` tant qu'il n'est pas connu, ou si la lecture échoue : pas de pastille plutôt qu'un zéro faux.
 */
export function useOpenItemCount(projectId: string | undefined, type: OpenItemType | null): number | null {
  const [result, setResult] = useState<{ key: string; count: number } | null>(null);
  const key = projectId && type ? `${projectId}:${type}` : null;

  useEffect(() => {
    if (!key || !projectId || !type) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let sequence = 0;
    const load = () => {
      const current = ++sequence;
      apiFetch<{ count: number }>(`/api/projects/${encodeURIComponent(projectId)}/open-items?type=${type}`)
        .then(data => { if (!cancelled && current === sequence) setResult({ key, count: Number(data?.count) || 0 }); })
        .catch(() => { if (!cancelled && current === sequence) setResult(null); });
    };
    const onWrite = (event: Event) => {
      if (!touchesOpenItems((event as CustomEvent<{ url: string }>).detail?.url ?? '')) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(load, RELOAD_DELAY_MS);
    };
    load();
    window.addEventListener(API_WRITE_EVENT, onWrite);
    window.addEventListener('focus', load);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      window.removeEventListener(API_WRITE_EVENT, onWrite);
      window.removeEventListener('focus', load);
    };
  }, [key, projectId, type]);

  return result && result.key === key ? result.count : null;
}
