// Logique pure de la vue Inspiration : grille en maçonnerie (principe de Gestalt, le design system
// de Pinterest, réécrit ici sans reprendre son code) et présentation d'une référence.
import type { InspirationItem } from '../types';

/** Largeur visée d'une colonne et écart entre deux références, en pixels. */
export const COLUMN_WIDTH = 236;
export const GUTTER = 16;
export const GUTTER_COMPACT = 8;
/** Sous cette largeur (téléphone), deux colonnes et un écart resserré. */
export const COMPACT_WIDTH = 560;
const MIN_COLUMNS = 2;

/** Rapport hauteur / largeur tant que l'image n'est pas mesurée, puis bornes d'affichage. */
export const DEFAULT_RATIO = 3 / 4;
const MIN_RATIO = 0.4;
const MAX_RATIO = 2.2;
/** Hauteur du titre et de la phase sous l'image, rapportée à la largeur de colonne. */
const CAPTION_RATIO = 0.22;

export function gutterFor(width: number): number {
  return width < COMPACT_WIDTH ? GUTTER_COMPACT : GUTTER;
}

export function columnCountFor(width: number): number {
  const gutter = gutterFor(width);
  return Math.max(MIN_COLUMNS, Math.floor((width + gutter) / (COLUMN_WIDTH + gutter)));
}

/** Rapport d'affichage : une capture très longue est recadrée plutôt que d'occuper toute la colonne. */
export function clampRatio(ratio: number | undefined): number {
  if (!ratio || !Number.isFinite(ratio) || ratio <= 0) return DEFAULT_RATIO;
  return Math.min(MAX_RATIO, Math.max(MIN_RATIO, ratio));
}

/** Range chaque référence, dans l'ordre, dans la colonne la moins haute (la plus à gauche à égalité). */
export function distributeMasonry<T extends { id: string }>(
  items: readonly T[], columnCount: number, ratioOf: (item: T) => number | undefined,
): T[][] {
  const columns: T[][] = Array.from({ length: Math.max(1, columnCount) }, () => []);
  const heights = columns.map(() => 0);
  for (const item of items) {
    const target = heights.indexOf(Math.min(...heights));
    columns[target].push(item);
    heights[target] += clampRatio(ratioOf(item)) + CAPTION_RATIO;
  }
  return columns;
}

/** Adresse ouvrable dans un lien : http(s) seulement, jamais `javascript:` ni `data:`. */
export function safeHttpUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

export function sourceHost(value: string | null | undefined): string {
  const href = safeHttpUrl(value);
  return href ? new URL(href).hostname.replace(/^www\./, '') : '';
}

function readableUrl(value: string): string {
  const href = safeHttpUrl(value);
  if (!href) return value;
  const url = new URL(href);
  let last = url.pathname.split('/').filter(Boolean).pop() ?? '';
  try { last = decodeURIComponent(last); } catch { /* adresse mal encodée : gardée telle quelle */ }
  return last.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[-_]+/g, ' ').trim() || sourceHost(value);
}

/** Titre affiché : une référence ajoutée par lien a son adresse pour titre, on en montre la fin lisible. */
export function itemTitle(item: Pick<InspirationItem, 'title' | 'source_url'>, untitled: string): string {
  const title = item.title?.trim();
  if (!title) return untitled;
  return title === item.source_url?.trim() ? readableUrl(title) : title;
}

const normalize = (value: string) => value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

/** Recherche sans accents ni casse sur le titre, la description, la catégorie, les tags et le site d'origine. */
export function matchesSearch(item: InspirationItem, query: string): boolean {
  const words = normalize(query).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const text = normalize([item.title, item.caption, item.category, ...(item.tags ?? []), sourceHost(item.source_url)].filter(Boolean).join(' '));
  return words.every(word => text.includes(word));
}
