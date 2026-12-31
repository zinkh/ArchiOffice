import { useEffect, useState } from 'react';
import { apiFetch } from '../lib/api';
import { API_WRITE_EVENT } from '../lib/apiWriteSignal';
import { touchesOpenItems, type ProjectOpenItems } from '../lib/openItems';

/** Laisse passer la synchronisation des tâches du chantier, différée de 1,5 s (server/taskSync.ts). */
const RELOAD_DELAY_MS = 2000;
/** Au retour sur la fenêtre, pas de relecture si la précédente est récente. */
const FOCUS_MIN_INTERVAL_MS = 60_000;

/**
 * Éléments à résoudre de chaque affaire ouverte. Relu après une écriture qui peut les changer et au retour sur la
 * fenêtre. Une affaire absente du résultat n'a pas encore été lue, ou la lecture a échoué : pas de pastille.
 */
export function useOpenItems(projectIds: string[], enabled: boolean): Record<string, ProjectOpenItems> {
  const [items, setItems] = useState<Record<string, ProjectOpenItems>>({});
  const key = enabled ? [...projectIds].sort().join(',') : '';

  useEffect(() => {
    if (!key) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let sequence = 0;
    let lastLoad = 0;
    const load = () => {
      const current = ++sequence;
      lastLoad = Date.now();
      apiFetch<Record<string, ProjectOpenItems>>(`/api/open-items?project_ids=${encodeURIComponent(key)}`)
        .then(data => { if (!cancelled && current === sequence) setItems(data ?? {}); })
        .catch(() => { if (!cancelled && current === sequence) setItems({}); });
    };
    const onWrite = (event: Event) => {
      if (!touchesOpenItems((event as CustomEvent<{ url: string }>).detail?.url ?? '')) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(load, RELOAD_DELAY_MS);
    };
    const onFocus = () => { if (Date.now() - lastLoad > FOCUS_MIN_INTERVAL_MS) load(); };
    load();
    window.addEventListener(API_WRITE_EVENT, onWrite);
    window.addEventListener('focus', onFocus);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      window.removeEventListener(API_WRITE_EVENT, onWrite);
      window.removeEventListener('focus', onFocus);
    };
  }, [key]);

  return items;
}
