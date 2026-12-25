// Requêtes des références d'inspiration, partagées par la vue d'une affaire et le catalogue du cabinet.
// Une référence sans affaire (`project_id` vide) entre au catalogue général.
import { apiFetch } from '../../lib/api';
import { queuedJsonRequest, queuedMultipartRequest } from '../../lib/offlineQueue';
import type { InspirationBoardItem, InspirationItem, InspirationPhase } from '../../types';

export interface CreatedItem {
  item: InspirationItem;
  placement?: InspirationBoardItem | null;
}

export type ItemPatch = Partial<Pick<InspirationItem, 'title' | 'caption' | 'phase' | 'category' | 'source_url' | 'visibility' | 'tags'>>;

export const DEFAULT_CATEGORY = 'architecture';
const TRANSIENT_STATUSES = [502, 503, 504];
const LOAD_ATTEMPTS = 3;
const NOT_MIGRATED = 'INSPIRATION_CATALOGUE_NOT_MIGRATED';

export const errorText = (err: unknown, fallback: string) => (err instanceof Error && err.message) || fallback;

type LoadResult<T> = { data: T; error?: undefined; transient?: undefined } | { data: null; error: unknown; transient: boolean };

/** Un 502-504 vient de la passerelle ou d'un serveur qui redémarre, jamais de la route : on relance deux fois. */
export async function loadWithRetry<T>(url: string): Promise<LoadResult<T>> {
  for (let attempt = 1; ; attempt++) {
    try {
      return { data: await apiFetch<T>(url) };
    } catch (error) {
      const { status, code } = (error ?? {}) as { status?: number; code?: string };
      const transient = TRANSIENT_STATUSES.includes(status ?? 0) && code !== NOT_MIGRATED;
      if (!transient || attempt >= LOAD_ATTEMPTS) return { data: null, error, transient };
      await new Promise(resolve => setTimeout(resolve, 1000 * attempt));
    }
  }
}

export function draftItem(
  projectId: string | null, title: string, phase: InspirationPhase, extra: Partial<InspirationItem>,
): InspirationItem {
  const now = new Date().toISOString();
  return {
    id: crypto.randomUUID(), project_id: projectId, title, phase, category: DEFAULT_CATEGORY,
    created_at: now, updated_at: now, pendingSync: true, ...extra,
  };
}

function creationFields(item: InspirationItem, placement: InspirationBoardItem | null): Record<string, string> {
  return {
    id: item.id, phase: item.phase, category: item.category, title: item.title ?? '',
    ...(item.project_id ? { project_id: item.project_id } : { general: '1' }),
    ...(placement ? { board_id: placement.board_id, placement_id: placement.id, z_index: String(placement.z_index ?? 0) } : {}),
  };
}

export const sendImage = (item: InspirationItem, file: File, placement: InspirationBoardItem | null) =>
  queuedMultipartRequest<CreatedItem>({
    entity: 'inspirationItem', id: item.id, method: 'POST', url: '/api/inspiration-items',
    blob: file, blobFieldName: 'file', blobFilename: file.name || 'inspiration.jpg',
    extraFields: creationFields(item, placement),
  });

export const sendLink = (item: InspirationItem, placement: InspirationBoardItem | null) =>
  queuedJsonRequest<CreatedItem>({
    entity: 'inspirationItem', id: item.id, method: 'POST', url: '/api/inspiration-items',
    body: { ...creationFields(item, placement), source_url: item.source_url },
  });

const itemUrl = (id: string) => '/api/inspiration-items/' + encodeURIComponent(id);

export const patchItemRequest = (id: string, patch: ItemPatch) =>
  queuedJsonRequest<InspirationItem>({ entity: 'inspirationItem', id: crypto.randomUUID(), method: 'PUT', url: itemUrl(id), body: patch });

export const deleteItemRequest = (id: string) =>
  queuedJsonRequest({ entity: 'inspirationItem', id: crypto.randomUUID(), method: 'DELETE', url: itemUrl(id) });

/** Hors file d'attente : le serveur doit recopier le fichier, il n'y a rien à montrer tant qu'il n'a pas répondu. */
export const copyItem = (
  id: string, projectId: string, board: { id: string; phase: InspirationPhase; rank: number } | null,
) => apiFetch<CreatedItem>(itemUrl(id) + '/copy', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    id: crypto.randomUUID(), project_id: projectId,
    ...(board ? { board_id: board.id, placement_id: crypto.randomUUID(), z_index: board.rank, phase: board.phase } : {}),
  }),
});
