import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { safeHttpUrl } from '../../lib/inspirationMasonry';
import { originOf } from '../../lib/inspirationProposals';
import type { InspirationItem, InspirationPhase } from '../../types';
import {
  copyItem, deleteItemRequest, draftItem, errorText, loadWithRetry, patchItemRequest, sendImage, sendLink, type ItemPatch,
} from './inspirationRequests';

export interface CatalogueProject {
  id: string;
  name: string;
  project_code?: string | null;
}

interface CataloguePayload {
  items: InspirationItem[];
  projects: CatalogueProject[];
  truncated: boolean;
}

const DEFAULT_PHASE: InspirationPhase = 'ESQ';

/** Références de tout le cabinet, celles des affaires et celles ajoutées sans affaire. */
export function useInspirationCatalogue() {
  const { t } = useTranslation();
  const [items, setItems] = useState<InspirationItem[]>([]);
  const [projects, setProjects] = useState<CatalogueProject[]>([]);
  const [truncated, setTruncated] = useState(false);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const loadId = useRef(0);
  const inFlight = useRef(new Set<string>());
  const previewUrls = useRef<string[]>([]);

  const reload = useCallback(async () => {
    const current = ++loadId.current;
    setStatus('loading');
    setError(null);
    const result = await loadWithRetry<CataloguePayload>('/api/inspiration-catalogue');
    if (current !== loadId.current) return;
    if (!result.data) {
      setError(result.transient ? t('inspiration_load_unavailable') : errorText(result.error, t('inspiration_catalogue_load_failed')));
      setStatus('error');
      return;
    }
    setItems(result.data.items || []);
    setProjects(result.data.projects || []);
    setTruncated(!!result.data.truncated);
    setStatus('ready');
  }, [t]);

  useEffect(() => {
    void reload();
    return () => { loadId.current += 1; };
  }, [reload]);

  useEffect(() => () => {
    for (const url of previewUrls.current) URL.revokeObjectURL(url);
  }, []);

  const projectById = useMemo(() => new Map(projects.map(project => [project.id, project])), [projects]);
  const receive = (item: InspirationItem) => setItems(prev => [item, ...prev.filter(i => i.id !== item.id)]);

  const addFiles = async (files: File[]) => {
    const images = files.filter(file => file.type.startsWith('image/'));
    if (!images.length) return;
    setBusy(true);
    setError(null);
    try {
      for (const file of images) {
        const draft = draftItem(null, file.name, DEFAULT_PHASE, {});
        const result = await sendImage(draft, file, null);
        if (result.data?.item) receive(result.data.item);
        else if (result.queued) {
          const preview = URL.createObjectURL(file);
          previewUrls.current.push(preview);
          receive({ ...draft, local_preview_url: preview });
        }
      }
    } catch (err) {
      setError(errorText(err, t('inspiration_upload_failed')));
    } finally {
      setBusy(false);
    }
  };

  const addUrl = async (value: string): Promise<boolean> => {
    const sourceUrl = safeHttpUrl(value);
    if (!sourceUrl) return false;
    setBusy(true);
    setError(null);
    try {
      const draft = draftItem(null, sourceUrl, DEFAULT_PHASE, { source_url: sourceUrl });
      const result = await sendLink(draft, null);
      if (result.data?.item) receive(result.data.item);
      else if (result.queued) receive(draft);
      return true;
    } catch (err) {
      setError(errorText(err, t('inspiration_url_add_failed')));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const updateItem = async (item: InspirationItem, patch: ItemPatch): Promise<boolean> => {
    setItems(prev => prev.map(i => i.id === item.id ? { ...i, ...patch } : i));
    try {
      await patchItemRequest(item.id, patch);
      return true;
    } catch (err) {
      setItems(prev => prev.map(i => i.id === item.id ? item : i));
      setError(errorText(err, t('inspiration_item_update_failed')));
      return false;
    }
  };

  const deleteItem = async (item: InspirationItem): Promise<boolean> => {
    setBusy(true);
    try {
      await deleteItemRequest(item.id);
      setItems(prev => prev.filter(i => i.id !== item.id));
      return true;
    } catch (err) {
      setError(errorText(err, t('inspiration_item_delete_failed')));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const copyToProject = async (item: InspirationItem, project: CatalogueProject): Promise<boolean> => {
    const key = originOf(item) + '/' + project.id;
    if (inFlight.current.has(key)) return false;
    inFlight.current.add(key);
    setBusy(true);
    setError(null);
    try {
      const { item: copy } = await copyItem(item.id, project.id, null);
      setItems(prev => prev.some(i => i.id === copy.id) ? prev : [...prev, copy]);
      setProjects(prev => prev.some(p => p.id === project.id) ? prev : [...prev, project]);
      return true;
    } catch (err) {
      setError(errorText(err, t('inspiration_copy_failed')));
      return false;
    } finally {
      inFlight.current.delete(key);
      setBusy(false);
    }
  };

  return {
    items, projects, projectById, truncated, status, busy, error, setError, reload,
    addFiles, addUrl, updateItem, deleteItem, copyToProject,
  };
}
