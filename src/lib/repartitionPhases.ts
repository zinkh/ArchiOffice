// Répartition des honoraires par phase, telle qu'elle s'affiche : pourcentages et montants arrondis
// au plus fort reste, pour que la somme des valeurs lues soit exactement le total. Affichage seul :
// les notes d'honoraires gardent les pourcentages non arrondis du contrat.

export interface PhaseHonoraires { id: string; name: string; pct?: number | string | null }

export interface PhaseRepartie { id: string; name: string; pct: number; montant: number }

export interface RepartitionPhases {
  phases: PhaseRepartie[];
  /** Somme des pourcentages affichés (100 pour une répartition complète). */
  totalPct: number;
  /** Somme des montants affichés, en euros. */
  totalMontant: number;
  /** Faux si les missions retenues ne couvrent pas 100 % des honoraires. */
  complete: boolean;
}

/** Centièmes : deux décimales, pour les pourcentages comme pour les euros. */
const CENTIEMES = 100;
/** Trois tiers saisis « 33,33 % » valent 100 % ; au-delà, l'écart est réel et doit se voir. */
const TOLERANCE_PCT = 0.015;
/** 0,57 x 100 vaut 56,99999... en calcul flottant : sans cette marge, il perdrait un centième. */
const MARGE_FLOTTANTE = 1e-6;

/**
 * Entiers dont la somme vaut `total` : chaque valeur est arrondie à l'entier inférieur, puis les
 * unités manquantes vont aux plus fortes parties décimales (à égalité, dans l'ordre de la liste).
 */
export function arrondirAuPlusFortReste(valeurs: number[], total: number): number[] {
  const planchers = valeurs.map(v => Math.floor(v + MARGE_FLOTTANTE));
  const manquants = Math.max(0, total - planchers.reduce((s, v) => s + v, 0));
  const servis = new Set(
    valeurs
      .map((v, i) => ({ i, reste: v - planchers[i] }))
      .sort((a, b) => (Math.abs(b.reste - a.reste) > MARGE_FLOTTANTE ? b.reste - a.reste : a.i - b.i))
      .slice(0, manquants)
      .map(({ i }) => i),
  );
  return planchers.map((v, i) => (servis.has(i) ? v + 1 : v));
}

const pctValide = (pct: unknown): number => {
  const n = Number(pct);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

export function repartirParPhase(honoraires: number, phases: PhaseHonoraires[]): RepartitionPhases {
  const pcts = phases.map(p => pctValide(p.pct));
  const somme = pcts.reduce((s, p) => s + p, 0);
  const complete = Math.abs(somme - 100) <= TOLERANCE_PCT;
  const base = complete ? 100 : somme;
  // Une répartition à 99,99 % est ramenée à 100 % avant l'arrondi.
  const parts = pcts.map(p => (somme > 0 ? (p * base) / somme : 0));

  const pctAffiches = arrondirAuPlusFortReste(parts.map(p => p * CENTIEMES), Math.round(base * CENTIEMES));
  const montants = arrondirAuPlusFortReste(
    parts.map(p => (honoraires * CENTIEMES * p) / 100),
    Math.round((honoraires * CENTIEMES * base) / 100),
  );
  const total = (centiemes: number[]) => centiemes.reduce((s, v) => s + v, 0) / CENTIEMES;
  return {
    phases: phases.map((p, i) => ({
      id: p.id, name: p.name, pct: pctAffiches[i] / CENTIEMES, montant: montants[i] / CENTIEMES,
    })),
    totalPct: total(pctAffiches),
    totalMontant: total(montants),
    complete,
  };
}

/** « 10,96 % », « 12 % » : deux décimales au plus, virgule française, espace insécable. */
export function formatPourcentage(pct: number): string {
  return `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }).format(pct)}\u00a0%`;
}
