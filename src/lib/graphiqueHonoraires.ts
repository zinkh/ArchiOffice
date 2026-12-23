// Géométrie du graphique « Honoraires HT par mois » : logique pure, sans React ni DOM.
import type { LigneMois, StatutEcheance } from './honorairesPlanning';

/** Ordre d'empilement, du bas vers le haut : du plus certain au moins certain. */
export const ORDRE_SERIES: readonly StatutEcheance[] = ['paye', 'facture', 'prevu'];

export type ModeGraphique = 'montant' | 'part';

export interface SegmentMois { cle: StatutEcheance; montant: number; bas: number; haut: number }

export interface ColonneMois {
  /** AAAA-MM */
  mois: string;
  segments: SegmentMois[];
  /** Total HT des séries affichées, toujours en euros. */
  total: number;
  /** Cumul HT des séries affichées depuis le début de la période. */
  cumul: number;
  /** Haut de la colonne, dans l'unité du mode (euros ou pourcentage). */
  sommet: number;
}

const TOLERANCE = 1e-9;
const arrondi = (n: number) => Math.round(n * 100) / 100;

/**
 * Empile les séries affichées. Une série masquée garde un segment d'épaisseur nulle, pour se
 * replier au lieu de disparaître. Un montant négatif (avoir) s'empile sous zéro. En mode « part »,
 * chaque segment est rapporté à la somme des valeurs absolues du mois.
 */
export function empilerMois(lignes: LigneMois[], affichees: ReadonlySet<StatutEcheance>, mode: ModeGraphique): ColonneMois[] {
  let cumul = 0;
  return lignes.map(ligne => {
    const montants = ORDRE_SERIES.map(cle => ({ cle, montant: affichees.has(cle) ? ligne[cle] : 0 }));
    const total = arrondi(montants.reduce((s, m) => s + m.montant, 0));
    const base = montants.reduce((s, m) => s + Math.abs(m.montant), 0);
    cumul = arrondi(cumul + total);
    let positif = 0;
    let negatif = 0;
    const segments = montants.map(({ cle, montant }) => {
      const valeur = mode === 'montant' ? montant : base === 0 ? 0 : (montant / base) * 100;
      if (valeur < 0) {
        const haut = negatif;
        negatif += valeur;
        return { cle, montant, bas: negatif, haut };
      }
      const bas = positif;
      positif += valeur;
      return { cle, montant, bas, haut: positif };
    });
    return { mois: ligne.mois, segments, total, cumul, sommet: positif };
  });
}

/** Graduations rondes (1, 2 ou 5 × 10^n) couvrant [min, max], zéro toujours compris. */
export function graduations(min: number, max: number, nombre = 4): number[] {
  const bas = Math.min(0, min);
  const haut = Math.max(0, max);
  if (haut === bas) return [0];
  const brut = (haut - bas) / nombre;
  const puissance = 10 ** Math.floor(Math.log10(brut));
  const pas = ([1, 2, 5, 10].find(m => m * puissance >= brut) ?? 10) * puissance;
  // Une somme de parts peut donner 100,00000000000001 : sans tolérance, l'axe monterait à 150 %.
  const debut = Math.floor(bas / pas + TOLERANCE);
  const fin = Math.ceil(haut / pas - TOLERANCE);
  return Array.from({ length: fin - debut + 1 }, (_, i) => (debut + i) * pas);
}

/** Une étiquette de mois sur combien afficher pour qu'elles ne se chevauchent pas. */
export function pasEtiquettes(largeurMois: number, largeurEtiquette = 48): number {
  return largeurMois <= 0 ? 1 : Math.max(1, Math.ceil(largeurEtiquette / largeurMois));
}
