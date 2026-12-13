// Numéros de téléphone français : « 06 12 34 56 78 », ou « +33 6 12 34 56 78 » avec l'indicatif.
// Un numéro étranger ou que l'on ne reconnaît pas n'est jamais modifié (seuls les espaces sont normalisés).

const PAIRS = /(\d{2})(?=\d)/g;

/** Formate un numéro français ; renvoie le texte nettoyé tel quel s'il n'en est pas un. */
export function formatPhoneFr(value: unknown): string {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw) return '';
  const fallback = raw.replace(/\s+/g, ' ');

  // Chiffres seuls ; « 0033 » et « +33 » valent le même indicatif, « +33 (0)6... » perd son 0 de trunk.
  let digits = raw.replace(/[^\d+]/g, '');
  const international = digits.startsWith('+') || digits.startsWith('00');
  digits = digits.replace(/^\+|^00/, '').replace(/\+/g, '');

  if (international) {
    if (!digits.startsWith('33')) return fallback;
    let national = digits.slice(2);
    if (national.length === 10 && national.startsWith('0')) national = national.slice(1);
    if (!/^[1-9]\d{8}$/.test(national)) return fallback;
    return `+33 ${national[0]} ${national.slice(1).replace(PAIRS, '$1 ')}`;
  }

  if (!/^0[1-9]\d{8}$/.test(digits)) return fallback;
  return digits.replace(PAIRS, '$1 ');
}
