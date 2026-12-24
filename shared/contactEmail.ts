// Mail de contact d'une consultation : lu dans l'avis (BOAMP, TED) ou dans le texte d'une annonce RSS.

const EMAIL = String.raw`[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,24}`;
/** Refuse une adresse coupée par le flux (« marches@ville.co... »). */
const NOT_CUT = String.raw`(?![\w-]|\.\w|\.{2,}|…)`;
const FULL_RE = new RegExp(`^${EMAIL}$`, 'i');
const TEXT_RE = new RegExp(EMAIL + NOT_CUT, 'gi');
const LABELLED_RE = new RegExp(String.raw`(?:mail|courriel|libellé)\s+du\s+contact[^:@\n]{0,20}:\s*(${EMAIL})${NOT_CUT}`, 'i');

/** Adresses présentes dans les avis mais qui ne joignent pas l'acheteur : robots, plateformes, tribunaux. */
const NOT_A_CONTACT = [
  /^(no|do-?not|ne-?pas)[._-]?(reply|repondre)/i,
  /^greffe[.@-]/i,
  /@(aws-france\.com|aws-achat\.com|juradm\.fr|justice\.fr)$/i,
];

export function normalizeContactEmail(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const email = raw.trim().replace(/^mailto:/i, '');
  if (email.length > 254 || !FULL_RE.test(email)) return null;
  return NOT_A_CONTACT.some(re => re.test(email)) ? null : email;
}

/** Première adresse qui joint l'acheteur. */
export function firstContactEmail(candidates: unknown[]): string | null {
  for (const candidate of candidates) {
    const email = normalizeContactEmail(candidate);
    if (email) return email;
  }
  return null;
}

/** Adresse citée dans un texte libre, celle annoncée comme « mail du contact » d'abord. */
export function contactEmailInText(text: string | null | undefined): string | null {
  if (!text) return null;
  return firstContactEmail([LABELLED_RE.exec(text)?.[1], ...(text.match(TEXT_RE) || [])]);
}
