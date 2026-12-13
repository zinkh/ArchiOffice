// ── Mise en page des PDF de l'analyse des offres (module ACT) ────────────────
// Le RAO, le PV d'ouverture et la synthèse économique se règlent comme la
// proposition : page verticale ou horizontale, avec ou sans saut de page entre
// les parties. Sans choix, chaque document garde la mise en page d'avant.
import { orientationPdf, type Orientation } from './exportOrientation';

export type DocumentAct = 'rao' | 'rao_detaille' | 'pv' | 'synthese';

export interface MiseEnPageAct {
  orientation: Orientation;
  /** Une nouvelle page à chaque partie (lot, tableau, synthèse) ; sinon elles s'enchaînent. */
  sautsDePage: boolean;
  /** Identifiants (`COLONNES`) des colonnes facultatives que le document n'imprime pas. */
  colonnesMasquees: string[];
  /** RAO : entreprises consultées classées par nom ou regroupées sous chaque lot. */
  classementConsultes: ClassementConsultes;
  /** RAO : estimation du lot, écart des offres à l'estimation, estimation des lots attribués. */
  afficherEstimation: boolean;
}

export type ClassementConsultes = 'nom' | 'lot';

/** Mise en page d'avant le choix : RAO et PV paysage, une page par lot ; synthèse paysage, d'un seul tenant ; toutes les colonnes. */
export const MISE_EN_PAGE_DEFAUT: Record<DocumentAct, MiseEnPageAct> = {
  rao: { orientation: 'paysage', sautsDePage: true, colonnesMasquees: [], classementConsultes: 'nom', afficherEstimation: false },
  // Rapport détaillé : un texte courant, donc vertical par défaut, un lot par page.
  rao_detaille: { orientation: 'portrait', sautsDePage: true, colonnesMasquees: [], classementConsultes: 'nom', afficherEstimation: false },
  pv: { orientation: 'paysage', sautsDePage: true, colonnesMasquees: [], classementConsultes: 'nom', afficherEstimation: false },
  synthese: { orientation: 'paysage', sautsDePage: false, colonnesMasquees: [], classementConsultes: 'nom', afficherEstimation: false },
};

/** Colonnes qu'on peut masquer, par document. Les colonnes d'identification (lot, entreprise, montant de base) restent toujours. */
export const COLONNES: Record<DocumentAct, { id: string; libelle: string }[]> = {
  rao: [
    { id: 'dce', libelle: 'DCE transmis le (entreprises consultées)' },
    { id: 'lots_chiffres', libelle: 'Lots chiffrés (entreprises consultées)' },
    { id: 'ecart', libelle: 'Écart au moins-disant' },
    { id: 'conformite', libelle: 'Conformité' },
    { id: 'notes', libelle: 'Notes prix, technique et autres critères' },
    { id: 'classement', libelle: 'Note globale et rang' },
    { id: 'moins_disant', libelle: 'Moins-disant (synthèse des retenues)' },
    { id: 'offres', libelle: 'Offres / consultées (synthèse des retenues)' },
  ],
  rao_detaille: [],
  pv: [
    { id: 'pieces', libelle: 'Pièces remises' },
    { id: 'total_ht', libelle: 'Total HT (avec options)' },
    { id: 'variantes', libelle: 'Variantes' },
    { id: 'remarques', libelle: 'Remarques' },
  ],
  synthese: [
    { id: 'est_apd', libelle: 'Estimation APD' },
    { id: 'est_pro_base', libelle: 'Estimation PRO base' },
    { id: 'est_pro_options', libelle: 'Estimation PRO + options' },
    { id: 'evolution', libelle: 'Évolution' },
    { id: 'moins_disant', libelle: 'Moins-disant' },
    { id: 'base_ht', libelle: 'Base HT' },
    { id: 'ecart_base', libelle: 'Écart base' },
    { id: 'base_options', libelle: 'Base + options HT' },
    { id: 'ecart_options', libelle: 'Écart base + options' },
    { id: 'objectif', libelle: 'Objectif' },
    { id: 'decision', libelle: 'Décision' },
  ],
};

export const resoudreMiseEnPage = (document: DocumentAct, choix?: Partial<MiseEnPageAct>): MiseEnPageAct => ({
  ...MISE_EN_PAGE_DEFAUT[document],
  ...(choix?.orientation ? { orientation: choix.orientation } : {}),
  ...(typeof choix?.sautsDePage === 'boolean' ? { sautsDePage: choix.sautsDePage } : {}),
  ...(choix?.classementConsultes === 'lot' || choix?.classementConsultes === 'nom' ? { classementConsultes: choix.classementConsultes } : {}),
  ...(typeof choix?.afficherEstimation === 'boolean' ? { afficherEstimation: choix.afficherEstimation } : {}),
  // Un identifiant inconnu est ignoré : il ne masque rien.
  ...(Array.isArray(choix?.colonnesMasquees)
    ? { colonnesMasquees: choix.colonnesMasquees.filter(id => COLONNES[document].some(c => c.id === id)) }
    : {}),
});

/**
 * Tri des colonnes d'un tableau : `ids` donne l'identifiant de chaque colonne (null = obligatoire).
 * `filtrer` retire les cellules des colonnes masquées d'une ligne (entête, corps ou pied), `styles`
 * recale les styles par colonne sur les nouveaux rangs.
 */
export function colonnesRetenues(ids: (string | null)[], masquees: readonly string[]) {
  const rangs = ids.map((_, i) => i).filter(i => ids[i] === null || !masquees.includes(ids[i] as string));
  return {
    filtrer: <T>(ligne: T[]): T[] => rangs.map(i => ligne[i]),
    styles: <S>(parRang: Record<number, S>): Record<number, S> => {
      const rendu: Record<number, S> = {};
      rangs.forEach((origine, nouveau) => { if (parRang[origine] !== undefined) rendu[nouveau] = parRang[origine]; });
      return rendu;
    },
  };
}

export const orientationJsPdf = (m: MiseEnPageAct) => orientationPdf(m.orientation);

// ── Dernier choix retenu (confort de l'écran, jamais indispensable) ──────────

const cle = (document: DocumentAct) => `act:mise-en-page:${document}`;

export function lireMiseEnPage(document: DocumentAct): MiseEnPageAct {
  try {
    const brut = typeof localStorage === 'undefined' ? null : localStorage.getItem(cle(document));
    if (brut) {
      const lu = JSON.parse(brut) as Partial<MiseEnPageAct>;
      const orientation = lu.orientation === 'portrait' || lu.orientation === 'paysage' ? lu.orientation : undefined;
      return resoudreMiseEnPage(document, { orientation, sautsDePage: lu.sautsDePage, colonnesMasquees: lu.colonnesMasquees,
        classementConsultes: lu.classementConsultes, afficherEstimation: lu.afficherEstimation });
    }
  } catch { /* stockage indisponible ou illisible : la mise en page par défaut s'applique */ }
  return MISE_EN_PAGE_DEFAUT[document];
}

export function memoriserMiseEnPage(document: DocumentAct, m: MiseEnPageAct): void {
  try { localStorage.setItem(cle(document), JSON.stringify(m)); } catch { /* sans stockage, le choix ne se retient pas */ }
}
