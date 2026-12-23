// Adresse du DCE d'un appel d'offres : lue dans l'avis (BOAMP, TED) ou saisie à la main.
import { normalizeWebLink } from './webLink';

/** Première adresse exploitable. Les avis eForms écrivent « &amp; » au lieu de « & ». */
export function firstDceUrl(candidates: unknown[]): string | null {
  for (const candidate of candidates) {
    if (typeof candidate !== 'string') continue;
    const url = normalizeWebLink(candidate.replace(/&amp;/gi, '&'));
    if (url) return url;
  }
  return null;
}

/** Vrai quand l'adresse mène à l'accueil de la plateforme, pas à la consultation elle-même. */
export function isPlatformHome(url: string): boolean {
  try {
    const { pathname, search } = new URL(url);
    return !search && /^\/(entreprise\/?)?$/i.test(pathname);
  } catch { return false; }
}
