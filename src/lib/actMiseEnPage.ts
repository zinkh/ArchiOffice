// ── Mise en page des PDF de l'analyse des offres (module ACT) ────────────────
// Le RAO, le PV d'ouverture et la synthèse économique se règlent comme la
// proposition : page verticale ou horizontale, avec ou sans saut de page entre
// les parties. Sans choix, chaque document garde la mise en page d'avant.
import { orientationPdf, type Orientation } from './exportOrientation';

export type DocumentAct = 'rao' | 'pv' | 'synthese';

export interface MiseEnPageAct {
  orientation: Orientation;
  /** Une nouvelle page à chaque partie (lot, tableau, synthèse) ; sinon elles s'enchaînent. */
  sautsDePage: boolean;
}

/** Mise en page d'avant le choix : RAO et PV paysage, une page par lot ; synthèse paysage, d'un seul tenant. */
export const MISE_EN_PAGE_DEFAUT: Record<DocumentAct, MiseEnPageAct> = {
  rao: { orientation: 'paysage', sautsDePage: true },
  pv: { orientation: 'paysage', sautsDePage: true },
  synthese: { orientation: 'paysage', sautsDePage: false },
};

export const resoudreMiseEnPage = (document: DocumentAct, choix?: Partial<MiseEnPageAct>): MiseEnPageAct => ({
  ...MISE_EN_PAGE_DEFAUT[document],
  ...(choix?.orientation ? { orientation: choix.orientation } : {}),
  ...(typeof choix?.sautsDePage === 'boolean' ? { sautsDePage: choix.sautsDePage } : {}),
});

export const orientationJsPdf = (m: MiseEnPageAct) => orientationPdf(m.orientation);

// ── Dernier choix retenu (confort de l'écran, jamais indispensable) ──────────

const cle = (document: DocumentAct) => `act:mise-en-page:${document}`;

export function lireMiseEnPage(document: DocumentAct): MiseEnPageAct {
  try {
    const brut = typeof localStorage === 'undefined' ? null : localStorage.getItem(cle(document));
    if (brut) {
      const lu = JSON.parse(brut) as Partial<MiseEnPageAct>;
      const orientation = lu.orientation === 'portrait' || lu.orientation === 'paysage' ? lu.orientation : undefined;
      return resoudreMiseEnPage(document, { orientation, sautsDePage: lu.sautsDePage });
    }
  } catch { /* stockage indisponible ou illisible : la mise en page par défaut s'applique */ }
  return MISE_EN_PAGE_DEFAUT[document];
}

export function memoriserMiseEnPage(document: DocumentAct, m: MiseEnPageAct): void {
  try { localStorage.setItem(cle(document), JSON.stringify(m)); } catch { /* sans stockage, le choix ne se retient pas */ }
}
