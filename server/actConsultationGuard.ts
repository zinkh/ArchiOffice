// Garde-fou de PUT /api/projects/:projectId/act contre l'effacement de la liste des entreprises consultées.
//
// Incident du 11 décembre 2026 (affaire SELIA) : un écran ACT dont la lecture initiale avait échoué a
// enregistré une consultation VIDE par-dessus une consultation de 80 entreprises, 10 offres et 23 pièces
// du DCE. `act_data.consultation` est un seul bloc jsonb réécrit en entier : la route n'avait aucun moyen
// de distinguer « la personne a retiré sa dernière entreprise » de « un client a perdu l'état qu'il devait
// éditer ». Ce module ferme ce cas, sans rien changer pour les écritures ordinaires.
//
// Règle : une écriture qui ramène à ZÉRO la liste des entreprises d'une consultation qui en porte
// aujourd'hui est refusée (409), sauf `confirm_vider: true` dans le corps. Les clients qui retirent
// vraiment la dernière entreprise (l'écran après une action de la personne, `manage_consultation` après
// sa confirmation en deux temps) posent ce drapeau.

export const ACT_VIDAGE_CODE = 'ACT_CONSULTATION_WOULD_BE_EMPTIED';
export const ACT_PERIME_CODE = 'ACT_CONSULTATION_STALE';

/**
 * Concurrence optimiste, à la demande : un client qui envoie `base_updated_at` (le `updated_at` de la
 * ligne tel qu'il l'a LU) voit son écriture refusée si la ligne a changé depuis (autre onglet, agent,
 * approbation d'une proposition). Sans `base_updated_at`, comportement d'avant (rétrocompatible).
 */
export function ecritureActPerimee(updatedAtStocke: unknown, corps: Record<string, unknown> | null | undefined): boolean {
  const base = corps?.base_updated_at;
  if (typeof base !== 'string' || !base || corps?.consultation === undefined || corps?.consultation === null) return false;
  if (typeof updatedAtStocke !== 'string' || !updatedAtStocke) return false;
  const a = Date.parse(base), b = Date.parse(updatedAtStocke);
  return Number.isFinite(a) && Number.isFinite(b) ? a !== b : base !== updatedAtStocke;
}

/** Nombre d'entreprises d'une consultation (0 pour tout ce qui n'est pas une consultation lisible). */
export function compterEntreprises(consultation: unknown): number {
  const liste = (consultation as { entreprises?: unknown } | null | undefined)?.entreprises;
  return Array.isArray(liste) ? liste.length : 0;
}

export interface VerdictEcritureAct {
  refuse: boolean;
  entreprises_enregistrees?: number;
}

/**
 * `stockee` : consultation actuellement en base (null si la ligne n'existe pas) ;
 * `corps` : corps de la requête. Une requête sans `consultation` (l'ancien écran, qui n'écrit que
 * `companies` et `lots`) ne touche pas à la consultation : jamais refusée ici.
 */
export function jugerEcritureAct(stockee: unknown, corps: Record<string, unknown> | null | undefined): VerdictEcritureAct {
  if (!corps || corps.consultation === undefined || corps.consultation === null) return { refuse: false };
  if (corps.confirm_vider === true) return { refuse: false };
  const avant = compterEntreprises(stockee);
  if (avant === 0) return { refuse: false };
  if (compterEntreprises(corps.consultation) > 0) return { refuse: false };
  return { refuse: true, entreprises_enregistrees: avant };
}
