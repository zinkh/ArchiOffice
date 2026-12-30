// Pastille des onglets d'une affaire : ce qui reste à résoudre selon la phase en cours. Partagé avec le serveur
// (server/routes/projectOpenItems.ts), donc sans dépendance au navigateur.
import type { ProjectTabId } from './projectTabs';

export const OPEN_ITEM_TYPES = ['taches', 'remarques', 'reserves'] as const;
export type OpenItemType = (typeof OPEN_ITEM_TYPES)[number];

export const isOpenItemType = (value: unknown): value is OpenItemType =>
  typeof value === 'string' && (OPEN_ITEM_TYPES as readonly string[]).includes(value);

/** Onglet qui porte la pastille, et couleur du type (palette des étiquettes, `--kb-*`). */
export const OPEN_ITEM_TAB: Record<OpenItemType, ProjectTabId> = { taches: 'TACHES', remarques: 'DET', reserves: 'AOR' };
export const OPEN_ITEM_TONE: Record<OpenItemType, 'bleu' | 'ocre' | 'brique'> = { taches: 'bleu', remarques: 'ocre', reserves: 'brique' };

/** Statuts qui ne demandent plus rien. Pour les remarques, même règle que « non levées » de l'onglet DET (observationsOpen.ts). */
export const CLOSED_STATUSES: Record<OpenItemType, readonly string[]> = {
  taches: ['done'],
  remarques: ['Levée'],
  reserves: ['Levée', 'Quitus Transmis', 'Pour mémoire'],
};

/**
 * Études et consultation : les tâches. Suivi des travaux (VISA, DET) : les remarques non levées. Réception : les
 * réserves. Si l'onglet concerné n'est pas affiché (hors mission), les tâches restent le repère.
 */
export function openItemTypeForPhase(phase: string | null | undefined, isTabVisible: (tab: ProjectTabId) => boolean): OpenItemType {
  const type: OpenItemType = phase === 'AOR' ? 'reserves' : phase === 'VISA' || phase === 'DET' ? 'remarques' : 'taches';
  return isTabVisible(OPEN_ITEM_TAB[type]) ? type : 'taches';
}

/** Une écriture sur cette adresse peut-elle changer un des compteurs ? */
export const touchesOpenItems = (url: string): boolean => 
  /\/(tasks|observations|reserves|receptions|visa-suivi|planning-chantier)(\/|\?|$)/.test(url);
