// Choix des images à proposer à une affaire parmi les références du cabinet (logique pure, sans IA) :
// même catégorie, mots en commun dans le titre, la description et les tags, même phase.
import type { InspirationItem } from '../types';

/** Catégorie posée d'office à l'ajout : la partager ne dit rien de la ressemblance. */
const NEUTRAL_CATEGORY = 'architecture';
const CATEGORY_SCORE = 4;
const WORD_SCORE = 2;
const MAX_WORDS = 3;
const PHASE_SCORE = 1;
const MIN_WORD_LENGTH = 4;
export const MAX_PROPOSALS = 60;
export const MAX_SIMILAR = 10;

/** Mots trop courants, ou venus d'un nom de fichier, pour rapprocher deux images. */
const COMMON_WORDS = new Set([
  'avec', 'dans', 'pour', 'sans', 'sous', 'vers', 'entre', 'plus', 'cette', 'leur', 'image', 'images', 'photo', 'photos',
  'capture', 'ecran', 'screenshot', 'whatsapp', 'projet', 'reference', 'inspiration', 'http', 'https', 'jpeg', 'webp', 'heic',
]);

interface Traits {
  category: string | null;
  words: ReadonlySet<string>;
  phase: string;
}

const normalize = (value: string) => value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim();

/** Pluriel simple ramené au singulier : « façades » rejoint « façade ». */
const singular = (word: string) => (word.length > MIN_WORD_LENGTH ? word.replace(/[sx]$/, '') : word);

export function categoryKey(item: Pick<InspirationItem, 'category'>): string | null {
  const category = singular(normalize(item.category || ''));
  return !category || category === NEUTRAL_CATEGORY ? null : category;
}

function traitsOf(item: InspirationItem): Traits {
  // Une adresse prise pour titre ne décrit pas l'image.
  const title = item.title && item.title !== item.source_url ? item.title : '';
  const words = normalize(`${title} ${item.caption ?? ''} ${(item.tags ?? []).join(' ')}`).split(/[^\p{L}\p{N}]+/u)
    .filter(word => word.length >= MIN_WORD_LENGTH && !/\d/.test(word) && !COMMON_WORDS.has(word))
    .map(singular);
  return { category: categoryKey(item), words: new Set(words), phase: item.phase };
}

/** Ressemblance de sujet (catégorie, mots), la phase ne servant qu'à départager. */
function subjectScore(a: Traits, b: Traits): number {
  const shared = [...a.words].filter(word => b.words.has(word)).length;
  return (a.category && a.category === b.category ? CATEGORY_SCORE : 0) + Math.min(shared, MAX_WORDS) * WORD_SCORE;
}

/** Une référence et ses copies dans d'autres affaires sont la même image. */
export const originOf = (item: Pick<InspirationItem, 'id' | 'origin_item_id'>): string => item.origin_item_id || item.id;

/** Une seule entrée par image, l'originale de préférence. */
export function uniqueImages(items: readonly InspirationItem[]): InspirationItem[] {
  const byOrigin = new Map<string, InspirationItem>();
  for (const item of items) {
    const known = byOrigin.get(originOf(item));
    if (!known || (known.origin_item_id && !item.origin_item_id)) byOrigin.set(originOf(item), item);
  }
  return [...byOrigin.values()];
}

/** Références publiques des autres cabinets, sans celles que le cabinet a déjà reprises (ou dont elles sont issues). */
export function sharedNotOwned(shared: readonly InspirationItem[], own: readonly InspirationItem[]): InspirationItem[] {
  const owned = new Set(own.map(originOf));
  return shared.filter(item => !owned.has(originOf(item)));
}

const byRecency = (a: InspirationItem, b: InspirationItem) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? ''));

/**
 * Images du cabinet absentes de l'affaire, les plus proches de ses références d'abord. Rien n'est écarté faute de
 * ressemblance : une affaire qui débute voit les références les plus récentes.
 */
export function rankProposals(
  projectItems: readonly InspirationItem[], catalogue: readonly InspirationItem[], limit = MAX_PROPOSALS,
): InspirationItem[] {
  const owned = new Set(projectItems.map(originOf));
  const projectTraits = projectItems.map(traitsOf);
  const phases = new Set(projectTraits.map(traits => traits.phase));
  return uniqueImages(catalogue)
    .filter(item => !owned.has(originOf(item)))
    .map(item => {
      const traits = traitsOf(item);
      const subject = projectTraits.reduce((best, own) => Math.max(best, subjectScore(own, traits)), 0);
      return { item, score: subject + (phases.has(traits.phase) ? PHASE_SCORE : 0) };
    })
    .sort((a, b) => b.score - a.score || byRecency(a.item, b.item))
    .slice(0, limit)
    .map(entry => entry.item);
}

/** Images dans le même esprit qu'une référence : un sujet en commun est exigé, la phase seule ne suffit pas. */
export function similarImages(
  reference: InspirationItem, candidates: readonly InspirationItem[], limit = MAX_SIMILAR,
): InspirationItem[] {
  const own = traitsOf(reference);
  return uniqueImages(candidates)
    .filter(item => originOf(item) !== originOf(reference))
    .map(item => {
      const traits = traitsOf(item);
      return { item, subject: subjectScore(own, traits), phase: traits.phase === own.phase ? PHASE_SCORE : 0 };
    })
    .filter(entry => entry.subject > 0)
    .sort((a, b) => (b.subject + b.phase) - (a.subject + a.phase) || byRecency(a.item, b.item))
    .slice(0, limit)
    .map(entry => entry.item);
}
