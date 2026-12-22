// ── Portée d'un import d'offre : le ou les lots que le fichier chiffre ───────
// Une entreprise ne remet que le bordereau de SON lot. Rapprocher son fichier de
// tout le document proposait des centaines d'articles étrangers au lot, et
// pouvait rattacher un prix à l'article de même numéro d'un autre lot.
// Logique pure, sans React, pour rester testable.
import type { Lot } from '../types/dpgf';
import type { DocumentAvecArticles } from './bpuImport';

/** Tous les lots du document. */
export const PORTEE_TOUS = '__tous__';
/** Tous les lots pour lesquels l'entreprise est consultée. */
export const PORTEE_ENTREPRISE = '__entreprise__';

/** `PORTEE_TOUS`, `PORTEE_ENTREPRISE` ou l'identifiant d'un lot DU DOCUMENT (`Lot.id`). */
export type PorteeImport = string;

/** Lots du document rattachés aux lots de projet donnés (`project_lots.id`). */
export function lotsRattaches(lots: Lot[], lotsProjetIds: readonly string[] = []): Lot[] {
  return lots.filter(l => !!l.projectLotId && lotsProjetIds.includes(l.projectLotId));
}

/**
 * Portée proposée : le lot d'où part l'import, à défaut celui ou ceux de
 * l'entreprise, à défaut tout le document (aucun lot rattaché : rien à limiter).
 */
export function porteeParDefaut(
  lots: Lot[], contexte: { lotProjetId?: string | null; lotsEntreprise?: readonly string[] },
): PorteeImport {
  const lotVise = contexte.lotProjetId ? lotsRattaches(lots, [contexte.lotProjetId]) : [];
  if (lotVise.length === 1) return lotVise[0].id;
  const siens = lotsRattaches(lots, contexte.lotsEntreprise);
  if (siens.length === 1) return siens[0].id;
  return siens.length > 1 ? PORTEE_ENTREPRISE : PORTEE_TOUS;
}

/** Document réduit aux lots de la portée, estimation comprise ; le document lui-même si rien n'est à limiter. */
export function limiterDocument(
  doc: DocumentAvecArticles, portee: PorteeImport, lotsEntreprise: readonly string[] = [],
): DocumentAvecArticles {
  if (portee === PORTEE_TOUS) return doc;
  const lots = portee === PORTEE_ENTREPRISE
    ? lotsRattaches(doc.lots, lotsEntreprise)
    : doc.lots.filter(l => l.id === portee);
  if (lots.length === 0 || lots.length === doc.lots.length) return doc;
  return { ...doc, lots, totalHT: lots.reduce((s, l) => s + (l.sousTotal || 0), 0) };
}
