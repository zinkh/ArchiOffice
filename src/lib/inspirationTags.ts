// Tags des références d'inspiration (logique pure, partagée par le serveur et les écrans).

export const MAX_TAGS = 20;
export const MAX_TAG_LENGTH = 40;

/** « Façade » et « facade » sont le même tag. */
export const tagKey = (tag: string): string =>
  tag.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim();

/** Tags propres : sans dièse ni espaces en trop, sans doublon, la première écriture étant conservée. */
export function cleanTags(values: readonly unknown[]): string[] {
  const byKey = new Map<string, string>();
  for (const value of values) {
    if (typeof value !== 'string') continue;
    const tag = value.replace(/\s+/g, ' ').trim().replace(/^#+\s*/, '').slice(0, MAX_TAG_LENGTH).trim();
    const key = tagKey(tag);
    if (key && !byKey.has(key)) byKey.set(key, tag);
  }
  return [...byKey.values()].slice(0, MAX_TAGS);
}

/** Saisie séparée par des virgules, ou tableau JSON d'un envoi multipart. */
export function parseTags(value: unknown): string[] {
  if (Array.isArray(value)) return cleanTags(value);
  if (typeof value !== 'string') return [];
  if (value.trim().startsWith('[')) {
    try {
      const parsed: unknown = JSON.parse(value);
      if (Array.isArray(parsed)) return cleanTags(parsed);
    } catch {
      // Pas du JSON : une saisie ordinaire qui commence par un crochet.
    }
  }
  return cleanTags(value.split(/[,;\n]/));
}

/** Tags du cabinet, les plus utilisés d'abord. Reçoit les plus récentes en premier : la plus ancienne écriture est gardée. */
export function countTags(items: readonly { tags?: readonly string[] | null }[]): { tag: string; count: number }[] {
  const byKey = new Map<string, { tag: string; count: number }>();
  for (const tag of items.flatMap(item => item.tags ?? [])) {
    const key = tagKey(tag);
    byKey.set(key, { tag, count: (byKey.get(key)?.count ?? 0) + 1 });
  }
  return [...byKey.values()].sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, 'fr'));
}
