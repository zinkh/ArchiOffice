// ── Le détail chiffré d'un marché : une seule lecture ────────────────────────
// Le montant attribué dans l'ACT, le DPGF joint au marché et la situation de
// travaux détaillée doivent donner le même total. Les trois suivent la règle du
// comparatif ACT (`totalLotQuantites`) : prix de l'entreprise, quantités
// retenues (celles du maître d'œuvre, sauf quantités acceptées), postes ajoutés
// compris, options et variantes exclues, article « pour mémoire » compté dès
// que l'entreprise l'a chiffré. La différence avec un montant attribué plus bas
// (remise commerciale, négociation) se porte sur une ligne à part.
import type { Lot, OffreDocument, PosteAjoute } from '../types/dpgf';
import { ajoutsEntreprise, chapitresDuLot, prixEntreprise } from './comparatifPrix';
import { quantiteRetenue, quantitesAcceptees, quantitesEntreprise, type BaseQuantites } from './quantitesOffre';

/** Identifiant de la ligne de remise d'un marché : son avancement suit celui des travaux. */
export const LIGNE_REMISE = 'remise-marche';
export const LIBELLE_REMISE_MARCHE = 'Remise commerciale et négociation';

export interface OffreRetenue {
  prix: Record<string, number | null>;
  /** Quantités retenues quand elles diffèrent de celles du document. */
  quantites: Record<string, number>;
  postes: PosteAjoute[];
}

const arrondi = (n: number) => Math.round(n * 100) / 100;

/** Offre d'une entreprise sur un lot, tous ses fichiers superposés comme dans le comparatif. */
export function offreRetenue(offres: OffreDocument[], offre: OffreDocument, lot: Lot, base: BaseQuantites = 'moe'): OffreRetenue {
  // Une offre rattachée par son seul nom n'a pas d'identifiant de consultation : elle se lit seule.
  const cle = offre.entrepriseId ?? offre.id;
  const docs = offre.entrepriseId ? offres : [{ ...offre, entrepriseId: cle }];
  const prixTous = prixEntreprise(docs, cle);
  const proposees = quantitesEntreprise(docs, cle);
  const acceptees = quantitesAcceptees(docs, cle);
  const prix: Record<string, number | null> = {};
  const quantites: Record<string, number> = {};
  for (const c of chapitresDuLot(lot)) for (const l of c.lignes) {
    if (prixTous[l.id] !== undefined) prix[l.id] = prixTous[l.id] ?? null;
    const moe = Number(l.quantite) || 0;
    const q = quantiteRetenue(base, moe, l.id, proposees, acceptees);
    if (q !== moe) quantites[l.id] = q;
  }
  return { prix, quantites, postes: ajoutsEntreprise(docs, cle, lot.id) };
}

/** Au moins un prix remis : sinon l'offre a été saisie au total et n'a pas de détail. */
export const aUnDetail = (o: Pick<OffreRetenue, 'prix' | 'postes'>): boolean =>
  Object.values(o.prix).some(p => typeof p === 'number') || o.postes.some(p => p.prixUnitaire != null);

/**
 * Remise (montant négatif) qui ramène le détail au montant attribué ; 0 sans
 * montant attribué, quand il n'est pas plus bas, ou quand l'écart n'est que
 * l'arrondi au centime des lignes. Un montant attribué plus HAUT que le détail
 * n'est jamais complété : il se signale.
 */
export function remiseDuMarche(totalLignes: number, montantAttribue: number | null | undefined, nbLignes: number): number {
  const cible = Number(montantAttribue) || 0;
  const ecart = arrondi(cible - totalLignes);
  return cible > 0 && ecart < -0.0051 * (nbLignes + 1) ? ecart : 0;
}
