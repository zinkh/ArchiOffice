export function parsePartnerAnalysis(value: unknown, documentText: string) {
  if (!value || typeof value !== 'object' || !('specialties' in value) || !Array.isArray(value.specialties)) return null;

  const normalize = (text: string) => text.replace(/\s+/g, ' ').trim();
  const names = new Map<string, string>();
  for (const item of value.specialties) {
    if (typeof item !== 'string') continue;
    const name = normalize(item);
    const key = name.toLowerCase();
    if (name && name.length <= 200 && !names.has(key)) names.set(key, name);
  }

  // A definite classification requires a verbatim clause from the extracted DCE.
  const excerpt = 'excerpt' in value && typeof value.excerpt === 'string' ? normalize(value.excerpt) : '';
  const verified = excerpt && excerpt.length <= 600 && normalize(documentText).includes(excerpt);
  const scope = verified && 'exclusivity' in value ? value.exclusivity : null;
  const exclusivity = scope === 'totale' || scope === 'partielle' || scope === 'aucune' ? scope : 'indeterminee';
  return { specialties: [...names.values()], exclusivity, excerpt: verified ? excerpt : null };
}
