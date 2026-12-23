// Géométrie du graphique « Honoraires HT par mois » : logique pure, sans React ni DOM.
import type { LigneMois, StatutEcheance } from './honorairesPlanning';
import type { AffairePrevue, MissionPrevue, ReglementMission } from './previsionnelMissions';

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

// ── Gantt par affaire et par mission, sur les mêmes mois que les colonnes ──

export interface CelluleGantt { index: number; mois: string; total: number; segments: { cle: StatutEcheance; montant: number }[] }
interface BarreGantt {
  /** Mois avec un règlement affiché, dans l'ordre. */
  cellules: CelluleGantt[];
  /** Total des règlements affichés sur la période. */
  total: number;
  /** Premier et dernier mois (index) de la barre grise, bornés à la période affichée. */
  debut: number;
  fin: number;
}
export interface LigneMissionGantt extends BarreGantt { mission: MissionPrevue }
export interface LigneGantt extends BarreGantt { project_id: string; missions: LigneMissionGantt[] }

function cellulesGantt(reglements: ReglementMission[], index: ReadonlyMap<string, number>, affichees: ReadonlySet<StatutEcheance>): CelluleGantt[] {
  const parMois = new Map<number, Record<StatutEcheance, number>>();
  for (const r of reglements) {
    const i = index.get(r.mois);
    if (i === undefined || !affichees.has(r.statut) || r.montant === 0) continue;
    const avant = parMois.get(i) ?? { paye: 0, facture: 0, prevu: 0 };
    parMois.set(i, { ...avant, [r.statut]: arrondi(avant[r.statut] + r.montant) });
  }
  return [...parMois].sort(([a], [b]) => a - b).map(([i, montants]) => {
    const segments = ORDRE_SERIES.filter(cle => montants[cle] !== 0).map(cle => ({ cle, montant: montants[cle] }));
    return { index: i, mois: reglements.find(r => index.get(r.mois) === i)!.mois, segments, total: arrondi(segments.reduce((s, x) => s + x.montant, 0)) };
  });
}

/** Barre couvrant la durée au planning, et toujours au moins les règlements. `null` si rien n'est dans la période. */
function barreGantt(cellules: CelluleGantt[], debutMois: string | null, finMois: string | null, mois: string[]): BarreGantt | null {
  const bornes = cellules.length ? [cellules[0].index, cellules[cellules.length - 1].index] : [];
  if (debutMois && finMois && debutMois <= mois[mois.length - 1] && finMois >= mois[0]) {
    bornes.push(mois.findIndex(m => m >= debutMois), mois.filter(m => m <= finMois).length - 1);
  }
  if (!bornes.length) return null;
  return { cellules, total: arrondi(cellules.reduce((s, c) => s + c.total, 0)), debut: Math.min(...bornes), fin: Math.max(...bornes) };
}

/**
 * Une ligne par affaire ayant un règlement affiché sur la période, triée par premier règlement,
 * avec une ligne par mission visible sur la période (règlement ou durée au planning).
 */
export function lignesGantt(affaires: AffairePrevue[], mois: string[], affichees: ReadonlySet<StatutEcheance>): LigneGantt[] {
  if (!mois.length) return [];
  const index = new Map(mois.map((m, i) => [m, i]));
  return affaires.flatMap((a): LigneGantt[] => {
    const cellules = cellulesGantt(a.missions.flatMap(m => m.reglements), index, affichees);
    if (!cellules.length) return [];
    const missions = a.missions.flatMap((mission): LigneMissionGantt[] => {
      const barre = barreGantt(cellulesGantt(mission.reglements, index, affichees), mission.debut, mission.fin, mois);
      return barre ? [{ mission, ...barre }] : [];
    });
    return [{
      project_id: a.project_id, missions, cellules,
      total: arrondi(cellules.reduce((s, c) => s + c.total, 0)),
      debut: Math.min(...missions.map(m => m.debut)), fin: Math.max(...missions.map(m => m.fin)),
    }];
  }).sort((a, b) => a.cellules[0].index - b.cellules[0].index || b.total - a.total);
}
