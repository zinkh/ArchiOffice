// Postes proposés dans le menu « Rattacher à… » d'un bordereau remis par une entreprise (import d'une offre).
// Seuls comptent les postes du lot visé et chiffrables : un poste « CCTP seul » (cctpOnly, lui-même ou son chapitre)
// décrit des prestations sans prix au bordereau et ne peut recevoir aucun prix d'entreprise.
import type { Lot } from '../types/dpgf';

export interface ArticleRattachable { id: string; numero: string; designation: string }

/**
 * Articles chiffrables du document, restreints aux lots du document rattachés aux lots du projet donnés
 * (`projectLotId`). Sans lot visé, ou si aucun lot du document n'y est rattaché, tous les lots sont gardés :
 * mieux vaut une liste large qu'une liste vide.
 */
export function articlesRattachables(lots: Lot[], lotsProjetIds?: readonly string[]): ArticleRattachable[] {
  const vises = lotsProjetIds?.length ? lots.filter(l => !!l.projectLotId && lotsProjetIds.includes(l.projectLotId)) : [];
  const retenus = vises.length > 0 ? vises : lots;
  const out: ArticleRattachable[] = [];
  const marche = (lignes: any[]) => lignes.forEach(l => {
    if (l.cctpOnly) return;
    if (l.children?.length) { marche(l.children); return; }
    out.push({ id: l.id, numero: l.numero, designation: l.designation });
  });
  for (const lot of retenus) for (const c of lot.chapitres) if (!c.cctpOnly) marche(c.lignes);
  return out;
}
