// ── Entreprises ayant remis une offre sur un lot (détail des offres, module ACT) ──
// Logique pure : le détail des offres ne liste que les entreprises qui ont remis
// quelque chose, et jamais ne fait disparaître une entreprise dont des prix sont
// déjà saisis. Tout se déduit de la consultation et des remises : aucune migration.

export interface EntrepriseRemise {
  id: string;
  lots_ids: string[];
  offre_recue_le?: string;
  offre_hors_archioffice?: boolean;
}

/** Une remise de l'espace de dépôt, réduite à ce qui compte ici. */
export interface DepotRemise {
  entreprise_id: string;
  lot_id: string | null;
  status: 'recu' | 'integre' | 'rejete' | 'retire';
}

/** Ce qui est déjà saisi pour le couple lot x entreprise. */
export interface SaisieLot {
  /** Montant du lot saisi (total du lot ou calculé d'après les postes). */
  montant: number;
  /** Au moins un prix de poste saisi ou importé. */
  aPrixPostes: boolean;
  /** Une négociation est déjà ouverte avec cette entreprise sur ce lot. */
  aNegociation: boolean;
}

export type OrigineRemise = 'archioffice' | 'hors_archioffice' | 'reception_datee' | 'saisie_existante';

/**
 * Origine de l'offre d'une entreprise sur un lot, ou `null` si elle n'a rien remis.
 * Compte comme remise : un dépôt sur l'espace de dépôt (reçu ou intégré, pour ce lot ou tous
 * lots), la case « Offre remise hors ArchiOffice », une date de réception d'offre, ou des prix
 * déjà saisis (une entreprise chiffrée ne doit jamais disparaître du tableau).
 */
export function origineRemise(
  e: EntrepriseRemise, lotId: string, depots: readonly DepotRemise[], saisie: SaisieLot,
): OrigineRemise | null {
  if (!e.lots_ids.includes(lotId)) return null;
  const deposee = depots.some(d => d.entreprise_id === e.id
    && (d.status === 'recu' || d.status === 'integre')
    && (!d.lot_id || d.lot_id === lotId));
  if (deposee) return 'archioffice';
  if (e.offre_hors_archioffice) return 'hors_archioffice';
  if (e.offre_recue_le) return 'reception_datee';
  if (saisie.montant > 0 || saisie.aPrixPostes || saisie.aNegociation) return 'saisie_existante';
  return null;
}

/** Sépare les entreprises consultées sur le lot entre celles qui ont remis une offre et les autres. */
export function partagerParRemise<E extends EntrepriseRemise>(
  entreprises: readonly E[], lotId: string, depots: readonly DepotRemise[],
  saisieDe: (entrepriseId: string) => SaisieLot,
): { avecOffre: E[]; sansOffre: E[] } {
  const avecOffre: E[] = [];
  const sansOffre: E[] = [];
  for (const e of entreprises) {
    if (!e.lots_ids.includes(lotId)) continue;
    (origineRemise(e, lotId, depots, saisieDe(e.id)) ? avecOffre : sansOffre).push(e);
  }
  return { avecOffre, sansOffre };
}
