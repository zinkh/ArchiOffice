import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '../lib/api';
import { trierCourriers } from '../lib/courriers';
import type { Courrier } from '../types';

/** Le registre du cabinet, ou les courriers d'une affaire. Un échec de lecture n'est jamais une liste vide. */
export function useCourriers(projectId?: string) {
  const [courriers, setCourriers] = useState<Courrier[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);

  const reload = useCallback(async () => {
    setLoading(true);
    setLoadFailed(false);
    try {
      const rows = await apiFetch<Courrier[]>(`/api/courriers${projectId ? `?project_id=${encodeURIComponent(projectId)}` : ''}`);
      setCourriers(trierCourriers(rows));
    } catch (err) {
      console.error('Lecture du courrier impossible :', err);
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => { reload(); }, [reload]);
  return { courriers, loading, loadFailed, reload };
}
