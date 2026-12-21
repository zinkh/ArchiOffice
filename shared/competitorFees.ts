// Honoraires des concurrents déduits de leurs notes de prix (courrier de
// non-retenue). Calcul pur : on connaît le montant de NOTRE offre et notre note
// de prix, on en tire le prix le plus bas de la consultation, puis le prix de
// chaque candidat noté. Ce sont des ESTIMATIONS : elles dépendent de la formule
// de notation du règlement de consultation, rarement écrite dans le courrier,
// d'où la formule et la note maximale réglables à l'écran.
import type { LetterCandidate, ParsedRejectionLetter } from './rejectionLetter';

/**
 * - `proportionnelle` : N = W × Pmin / P (la plus courante en maîtrise d'œuvre).
 * - `lineaire` : N = W × (1 − (P − Pmin) / Pmin), un point d'écart relatif au moins-disant coûte W points.
 */
export type PriceFormula = 'proportionnelle' | 'lineaire';
export const PRICE_FORMULAS: PriceFormula[] = ['proportionnelle', 'lineaire'];

export type PriceWeightSource = 'courrier' | 'appel_offres' | 'deduite' | 'defaut';

export interface PriceWeight { weight: number; source: PriceWeightSource }

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Note de prix d'un candidat, ou null s'il n'en a pas. */
export function pricePoints(c: Pick<LetterCandidate, 'scores'>): number | null {
  const s = c.scores.filter(x => x.kind === 'prix');
  return s.length ? round2(s.reduce((a, x) => a + x.points, 0)) : null;
}
/** Notes hors prix (technique et autres critères). */
export function nonPricePoints(c: Pick<LetterCandidate, 'scores'>): number {
  return round2(c.scores.filter(x => x.kind !== 'prix').reduce((a, x) => a + x.points, 0));
}

/**
 * Note maximale du critère prix, par ordre de confiance : écrite dans le courrier,
 * pondération de l'appel d'offres, déduite des notes (barème sur 100, un seul
 * autre critère dont la meilleure note est ronde : elle est prise pour son
 * maximum), sinon 40 (pondération 60/40, la plus fréquente).
 */
export function deducePriceWeight(letter: ParsedRejectionLetter, tenderCriteria: Array<{ label: string; weight_pct: number }> = []): PriceWeight {
  const priceMax = letter.criteria.find(c => c.kind === 'prix' && c.max)?.max;
  const observed = Math.max(0, ...letter.candidates.map(c => pricePoints(c) ?? 0));
  if (priceMax && priceMax >= observed) return { weight: priceMax, source: 'courrier' };
  const fromTender = tenderCriteria.filter(c => /prix|financ|co[uû]t|honorair|montant/i.test(c.label)).reduce((a, c) => a + (Number(c.weight_pct) || 0), 0);
  if (fromTender > 0 && fromTender <= 100 && fromTender >= observed) return { weight: fromTender, source: 'appel_offres' };
  const others = letter.criteria.filter(c => c.kind !== 'prix');
  const totals = letter.candidates.map(c => c.total ?? 0);
  if (others.length === 1 && Math.max(0, ...totals) <= 100) {
    const bestOther = Math.max(0, ...letter.candidates.map(nonPricePoints));
    const otherMax = others[0].max ?? (bestOther > 0 && bestOther % 5 === 0 ? bestOther : null);
    if (otherMax && 100 - otherMax >= observed && 100 - otherMax > 0) return { weight: round2(100 - otherMax), source: 'deduite' };
  }
  return { weight: Math.max(40, Math.ceil(observed)), source: 'defaut' };
}

/** Prix le plus bas de la consultation, tiré de notre offre. */
export function lowestPrice(formula: PriceFormula, weight: number, ourFee: number, ourPoints: number): number | null {
  if (!(weight > 0 && ourFee > 0 && ourPoints >= 0 && ourPoints <= weight)) return null;
  if (formula === 'proportionnelle') return ourPoints > 0 ? (ourFee * ourPoints) / weight : null;
  const k = 2 - ourPoints / weight;
  return k > 0 ? ourFee / k : null;
}

/** Prix correspondant à une note, connaissant le prix le plus bas. */
export function priceForPoints(formula: PriceFormula, weight: number, lowest: number, points: number): number | null {
  if (!(weight > 0 && lowest > 0 && points >= 0 && points <= weight)) return null;
  if (formula === 'proportionnelle') return points > 0 ? (lowest * weight) / points : null;
  return lowest * (2 - points / weight);
}

export interface CompetitorFeeRow {
  name: string | null;
  isSelf: boolean;
  isWinner: boolean;
  /** Ligne déduite : le moins-disant, non nommé dans le courrier. */
  isLowestUnnamed: boolean;
  pricePoints: number | null;
  otherPoints: number;
  total: number | null;
  fee: number | null;
  /** Écart avec notre offre, en euros et en %. */
  deltaFee: number | null;
  deltaPct: number | null;
  /** Taux d'honoraires sur le coût des travaux, s'il est connu. */
  rate: number | null;
}

export interface FeeComparison {
  formula: PriceFormula;
  weight: number;
  ourFee: number;
  lowest: number | null;
  rows: CompetitorFeeRow[];
  /** Ce qu'il aurait fallu pour égaler l'attributaire. */
  toWin: {
    winnerTotal: number;
    techGap: number;
    /** Note de prix qu'il aurait fallu, à notes techniques et prix des autres inchangés. */
    neededPricePoints: number;
    reachableByPrice: boolean;
    /** Montant qui aurait donné cette note (si atteignable). */
    neededFee: number | null;
    neededDiscountPct: number | null;
  } | null;
  warnings: string[];
}

export interface FeeComparisonInput {
  letter: ParsedRejectionLetter;
  ourFee: number;
  weight: number;
  formula: PriceFormula;
  /** Coût prévisionnel des travaux, pour exprimer les taux d'honoraires. */
  constructionCost?: number | null;
}

export function compareCompetitorFees({ letter, ourFee, weight, formula, constructionCost }: FeeComparisonInput): FeeComparison {
  const warnings: string[] = [];
  const self = letter.candidates.find(c => c.isSelf);
  const ourPoints = self ? pricePoints(self) : null;
  const lowest = ourPoints !== null ? lowestPrice(formula, weight, ourFee, ourPoints) : null;
  if (!self) warnings.push('Notes de votre offre absentes : aucune estimation possible.');
  else if (ourPoints === null) warnings.push('Votre note de prix est absente : aucune estimation possible.');
  else if (ourPoints > weight) warnings.push(`Votre note de prix (${ourPoints}) dépasse la note maximale réglée (${weight}) : corrigez la note maximale.`);
  else if (lowest === null) warnings.push("Montant de votre offre manquant : saisissez-le pour estimer les honoraires des concurrents.");

  const rate = (fee: number | null) => (fee !== null && constructionCost && constructionCost > 0 ? round2((fee / constructionCost) * 100) : null);
  const row = (c: LetterCandidate): CompetitorFeeRow => {
    const pts = pricePoints(c);
    const fee = c.isSelf ? (ourFee > 0 ? ourFee : null) : lowest !== null && pts !== null ? priceForPoints(formula, weight, lowest, pts) : null;
    const rounded = fee !== null ? Math.round(fee) : null;
    return {
      name: c.name, isSelf: c.isSelf, isWinner: c.isWinner, isLowestUnnamed: false,
      pricePoints: pts, otherPoints: nonPricePoints(c), total: c.total,
      fee: rounded, deltaFee: rounded !== null && ourFee > 0 && !c.isSelf ? rounded - Math.round(ourFee) : null,
      deltaPct: rounded !== null && ourFee > 0 && !c.isSelf ? round2(((rounded - ourFee) / ourFee) * 100) : null,
      rate: rate(rounded),
    };
  };
  const rows = letter.candidates.map(row);
  // Le moins-disant obtient la note maximale ; s'il n'est pas dans le courrier, on l'ajoute sans nom.
  if (lowest !== null && !rows.some(r => r.pricePoints !== null && Math.abs(r.pricePoints - weight) < 0.01)) {
    const fee = Math.round(lowest);
    rows.push({
      name: null, isSelf: false, isWinner: false, isLowestUnnamed: true, pricePoints: weight, otherPoints: 0, total: null,
      fee, deltaFee: fee - Math.round(ourFee), deltaPct: round2(((fee - ourFee) / ourFee) * 100), rate: rate(fee),
    });
  }

  let toWin: FeeComparison['toWin'] = null;
  const winner = letter.candidates.find(c => c.isWinner);
  if (self && winner && winner.total !== null) {
    const ourOther = nonPricePoints(self);
    const needed = round2(winner.total - ourOther);
    const reachable = needed <= weight;
    const neededFee = reachable && lowest !== null ? priceForPoints(formula, weight, lowest, Math.max(needed, 0.01)) : null;
    toWin = {
      winnerTotal: winner.total,
      techGap: round2(nonPricePoints(winner) - ourOther),
      neededPricePoints: needed,
      reachableByPrice: reachable,
      neededFee: neededFee !== null ? Math.round(neededFee) : null,
      neededDiscountPct: neededFee !== null && ourFee > 0 ? round2(((ourFee - neededFee) / ourFee) * 100) : null,
    };
  }
  return { formula, weight, ourFee, lowest: lowest !== null ? Math.round(lowest) : null, rows, toWin, warnings };
}
