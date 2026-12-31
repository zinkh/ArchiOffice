// Pastille des affaires ouvertes, en haut de l'écran : ce qui reste à résoudre selon la phase en cours de chacune.
// Partagé avec le serveur (server/routes/projectOpenItems.ts), donc sans dépendance au navigateur.

export type OpenItemType = 'taches' | 'remarques' | 'reserves';
export interface ProjectOpenItems { type: OpenItemType; count: number }

/** Couleur de chaque type (palette des étiquettes, `--kb-*`). */
export const OPEN_ITEM_TONE: Record<OpenItemType, 'bleu' | 'ocre' | 'brique'> = { taches: 'bleu', remarques: 'ocre', reserves: 'brique' };

/** Statuts qui ne demandent plus rien. Pour les remarques, même règle que « non levées » de l'onglet DET (observationsOpen.ts). */
export const CLOSED_STATUSES: Record<OpenItemType, readonly string[]> = {
  taches: ['done'],
  remarques: ['Levée'],
  reserves: ['Levée', 'Quitus Transmis', 'Pour mémoire'],
};

/** Études et consultation : les tâches. Suivi des travaux (VISA, DET) : les remarques non levées. Réception : les réserves. */
export function openItemTypeForPhase(phase: string | null | undefined): OpenItemType {
  if (phase === 'AOR') return 'reserves';
  return phase === 'VISA' || phase === 'DET' ? 'remarques' : 'taches';
}

/** Une écriture sur cette adresse peut-elle changer un compteur (ou la phase, donc son type) ? */
export const touchesOpenItems = (url: string): boolean =>
  /\/(tasks|observations|reserves|receptions|visa-suivi|planning-chantier|phase)(\/|\?|$)/.test(url);
