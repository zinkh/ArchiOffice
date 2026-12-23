import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { queuedJsonRequest } from '../../lib/offlineQueue';
import { safeHttpUrl } from '../../lib/inspirationMasonry';
import { originOf } from '../../lib/inspirationProposals';
import {
  copyItem, deleteItemRequest, draftItem, errorText, loadWithRetry, patchItemRequest, sendImage, sendLink, type ItemPatch,
} from './inspirationRequests';
import type {
  InspirationBoard, InspirationBoardItem, InspirationItem, InspirationPhase,
} from '../../types';

interface InspirationPayload {
  boards: InspirationBoard[];
  items: InspirationItem[];
  placements: InspirationBoardItem[];
}

/** Références, planches et compositions d'une affaire : lecture, puis écritures optimistes rejouables hors ligne. */
export function useInspirations(projectId: string) {
  const { t } = useTranslation();
  const [boards, setBoards] = useState<InspirationBoard[]>([]);
  const [items, setItems] = useState<InspirationItem[]>([]);
  const [placements, setPlacements] = useState<InspirationBoardItem[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const previewUrls = useRef<string[]>([]);
  // Couples planche/référence dont l'écriture est en cours : un double appui n'en envoie pas une seconde.
  const inFlight = useRef(new Set<string>());
  const loadId = useRef(0);
  // « Annuler » s'exécute plus tard que le rendu qui l'a créé : il lit toujours l'état courant.
  const placementsRef = useRef(placements);
  placementsRef.current = placements;

  const reload = useCallback(async () => {
    const current = ++loadId.current;
    setStatus('loading');
    setError(null);
    const result = await loadWithRetry<InspirationPayload>('/api/inspiration-boards?project_id=' + encodeURIComponent(projectId));
    if (current !== loadId.current) return;
    if (!result.data) {
      setError(result.transient ? t('inspiration_load_unavailable') : errorText(result.error, t('inspiration_load_failed')));
      setStatus('error');
      return;
    }
    setBoards(result.data.boards || []);
    setItems(result.data.items || []);
    setPlacements(result.data.placements || []);
    setStatus('ready');
  }, [projectId, t]);

  useEffect(() => {
    void reload();
    return () => { loadId.current += 1; };
  }, [reload]);

  useEffect(() => () => {
    for (const url of previewUrls.current) URL.revokeObjectURL(url);
  }, []);

  const boardIdsByItem = useMemo(() => {
    const map = new Map<string, Set<string>>();
    for (const p of placements) map.set(p.item_id, new Set([...(map.get(p.item_id) ?? []), p.board_id]));
    return map;
  }, [placements]);

  const itemsByBoard = useMemo(() => {
    const byId = new Map(items.map(item => [item.id, item]));
    const map = new Map<string, InspirationItem[]>();
    const sorted = [...placements].sort((a, b) => Number(a.z_index ?? 0) - Number(b.z_index ?? 0));
    for (const p of sorted) {
      const item = byId.get(p.item_id);
      if (item) map.set(p.board_id, [...(map.get(p.board_id) ?? []), item]);
    }
    return map;
  }, [items, placements]);

  const nextRank = (boardId: string) => placementsRef.current
    .filter(p => p.board_id === boardId)
    .reduce((max, p) => Math.max(max, Number(p.z_index ?? 0) + 1), 0);

  const createBoard = async (title: string, phase: InspirationPhase): Promise<InspirationBoard | null> => {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const board: InspirationBoard = {
      id, project_id: projectId, title, phase, format: 'A3L', layout: 'grid', created_at: now, updated_at: now,
    };
    setBusy(true);
    setError(null);
    try {
      const result = await queuedJsonRequest<InspirationBoard>({
        entity: 'inspirationBoard', id, method: 'POST', url: '/api/inspiration-boards', body: board,
      });
      const saved = result.queued || !result.data ? { ...board, pendingSync: true } : result.data;
      setBoards(prev => [saved, ...prev.filter(b => b.id !== id)]);
      return saved;
    } catch (err) {
      setError(errorText(err, t('inspiration_board_create_failed')));
      return null;
    } finally {
      setBusy(false);
    }
  };

  const updateBoard = async (board: InspirationBoard, patch: Partial<Pick<InspirationBoard, 'layout' | 'format'>>) => {
    setBoards(prev => prev.map(b => b.id === board.id ? { ...b, ...patch } : b));
    try {
      await queuedJsonRequest<InspirationBoard>({
        entity: 'inspirationBoard', id: crypto.randomUUID(), method: 'PUT',
        url: '/api/inspiration-boards/' + encodeURIComponent(board.id), body: patch,
      });
    } catch (err) {
      setBoards(prev => prev.map(b => b.id === board.id ? board : b));
      setError(errorText(err, t('inspiration_board_update_failed')));
    }
  };

  const receiveItem = (item: InspirationItem, placement?: InspirationBoardItem | null) => {
    setItems(prev => [item, ...prev.filter(i => i.id !== item.id)]);
    if (placement) setPlacements(prev => [...prev.filter(p => p.id !== placement.id), placement]);
  };

  const draftPlacement = (boardId: string, itemId: string, rank = nextRank(boardId)): InspirationBoardItem => ({
    id: crypto.randomUUID(), project_id: projectId, board_id: boardId, item_id: itemId, z_index: rank, pendingSync: true,
  });

  const addFiles = async (files: File[], phase: InspirationPhase, boardId: string | null) => {
    const images = files.filter(file => file.type.startsWith('image/'));
    if (!images.length) return;
    setBusy(true);
    setError(null);
    try {
      for (const [index, file] of images.entries()) {
        const preview = URL.createObjectURL(file);
        previewUrls.current.push(preview);
        const item = draftItem(projectId, file.name, phase, { local_preview_url: preview });
        const placement = boardId ? draftPlacement(boardId, item.id, nextRank(boardId) + index) : null;
        const result = await sendImage(item, file, placement);
        if (result.data?.item) {
          receiveItem(result.data.item, result.data.placement);
          URL.revokeObjectURL(preview);
          previewUrls.current = previewUrls.current.filter(url => url !== preview);
        } else if (result.queued) {
          receiveItem(item, placement);
        }
      }
    } catch (err) {
      setError(errorText(err, t('inspiration_upload_failed')));
    } finally {
      setBusy(false);
    }
  };

  const addUrl = async (value: string, phase: InspirationPhase, boardId: string | null): Promise<boolean> => {
    const sourceUrl = safeHttpUrl(value);
    if (!sourceUrl) return false;
    const item = draftItem(projectId, sourceUrl, phase, { source_url: sourceUrl });
    const placement = boardId ? draftPlacement(boardId, item.id) : null;
    setBusy(true);
    setError(null);
    try {
      const result = await sendLink(item, placement);
      if (result.data?.item) receiveItem(result.data.item, result.data.placement);
      else if (result.queued) receiveItem(item, placement);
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
      setPlacements(prev => prev.filter(p => p.item_id !== item.id));
      return true;
    } catch (err) {
      setError(errorText(err, t('inspiration_item_delete_failed')));
      return false;
    } finally {
      setBusy(false);
    }
  };

  /** `rank` sert à « Annuler » un retrait : la référence retrouve sa place dans la planche. */
  const addToBoard = async (boardId: string, itemId: string, rank?: number): Promise<boolean> => {
    const key = boardId + '/' + itemId;
    if (inFlight.current.has(key)) return false;
    if (placementsRef.current.some(p => p.board_id === boardId && p.item_id === itemId)) return false;
    inFlight.current.add(key);
    const placement = draftPlacement(boardId, itemId, rank);
    setPlacements(prev => [...prev, placement]);
    try {
      const result = await queuedJsonRequest<InspirationBoardItem>({
        entity: 'inspirationBoardItem', id: placement.id, method: 'POST',
        url: '/api/inspiration-boards/' + encodeURIComponent(boardId) + '/items',
        body: { id: placement.id, project_id: projectId, item_id: itemId, z_index: placement.z_index },
      });
      if (!result.queued && result.data) {
        const saved = result.data;
        setPlacements(prev => prev.map(p => p.id === placement.id ? saved : p));
      }
      return true;
    } catch (err) {
      setPlacements(prev => prev.filter(p => p.id !== placement.id));
      setError(errorText(err, t('inspiration_board_add_failed')));
      return false;
    } finally {
      inFlight.current.delete(key);
    }
  };

  /** Rend le rang qu'occupait la référence, ou `null` si rien n'a été retiré. */
  const removeFromBoard = async (boardId: string, itemId: string): Promise<number | null> => {
    const key = boardId + '/' + itemId;
    const removed = placementsRef.current.find(p => p.board_id === boardId && p.item_id === itemId);
    if (!removed || inFlight.current.has(key)) return null;
    inFlight.current.add(key);
    setPlacements(prev => prev.filter(p => p.id !== removed.id));
    try {
      await queuedJsonRequest({
        entity: 'inspirationBoardItem', id: crypto.randomUUID(), method: 'DELETE',
        url: '/api/inspiration-boards/' + encodeURIComponent(boardId) + '/items/' + encodeURIComponent(itemId),
      });
      return Number(removed.z_index ?? 0);
    } catch (err) {
      setPlacements(prev => [...prev, removed]);
      setError(errorText(err, t('inspiration_board_remove_failed')));
      return null;
    } finally {
      inFlight.current.delete(key);
    }
  };

  /** Reprend une référence du catalogue dans l'affaire, et sur une planche si elle est précisée. */
  const copyFromCatalogue = async (source: InspirationItem, board: InspirationBoard | null): Promise<InspirationItem | null> => {
    const key = 'copy/' + originOf(source);
    if (inFlight.current.has(key)) return null;
    inFlight.current.add(key);
    setBusy(true);
    setError(null);
    try {
      const { item, placement } = await copyItem(source.id, projectId, board
        ? { id: board.id, phase: board.phase, rank: nextRank(board.id) }
        : null);
      receiveItem(item, placement);
      return item;
    } catch (err) {
      setError(errorText(err, t('inspiration_copy_failed')));
      return null;
    } finally {
      inFlight.current.delete(key);
      setBusy(false);
    }
  };

  return {
    boards, items, status, busy, error, setError, reload, boardIdsByItem, itemsByBoard,
    createBoard, updateBoard, addFiles, addUrl, updateItem, deleteItem, addToBoard, removeFromBoard, copyFromCatalogue,
  };
}
