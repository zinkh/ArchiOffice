import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { apiFetch } from '../../lib/api';
import type { InspirationItem } from '../../types';
import { errorText } from './inspirationRequests';

interface PublicPayload {
  enabled: boolean;
  items: InspirationItem[];
  truncated: boolean;
}

const URL = '/api/inspiration-public';
const NOT_MIGRATED = 'INSPIRATION_VISIBILITY_NOT_MIGRATED';

/** Références publiques des autres cabinets, et le choix de la personne de les voir ou non. */
export function useInspirationPublic() {
  const { t } = useTranslation();
  // Vide tant que la lecture n'a pas réussi : l'interrupteur n'affiche jamais un état supposé.
  const [data, setData] = useState<PublicPayload | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);

  const run = useCallback(async (init?: RequestInit) => {
    setBusy(true);
    setError(null);
    try {
      const payload = await apiFetch<PublicPayload>(URL, init);
      if (alive.current) setData(payload);
    } catch (err) {
      const unavailable = (err as { code?: string } | null)?.code === NOT_MIGRATED;
      if (alive.current && !unavailable) setError(errorText(err, t('inspiration_public_failed')));
    } finally {
      if (alive.current) setBusy(false);
    }
  }, [t]);

  useEffect(() => {
    alive.current = true;
    void run();
    return () => { alive.current = false; };
  }, [run]);

  const setEnabled = (enabled: boolean) => run({
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled }),
  });

  return { data, busy, error, setError, setEnabled };
}
