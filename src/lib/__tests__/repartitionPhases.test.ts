import { describe, expect, it } from 'vitest';
import { arrondirAuPlusFortReste, formatPourcentage, repartirParPhase } from '../repartitionPhases';

const phases = (...pcts: Array<number | string | null>) => pcts.map((pct, i) => ({ id: `m${i}`, name: `M${i}`, pct }));
const centimes = (valeurs: number[]) => valeurs.reduce((s, v) => s + Math.round(v * 100), 0);

// Pourcentages réels d'un contrat repris d'une proposition (total des honoraires : 24 795 €).
const CONTRAT = [
  10.964710627142567, 10.964710627142567, 16.66674732809034, 16.66674732809034,
  5.701996370235935, 5.701996370235935, 27.63105464811454, 5.7020367009477715,
];

describe('repartirParPhase', () => {
  it('affiche des pourcentages à deux décimales dont la somme vaut 100 %', () => {
    const r = repartirParPhase(24795, phases(...CONTRAT));
    expect(r.phases.map(p => p.pct)).toEqual([10.97, 10.96, 16.67, 16.67, 5.7, 5.7, 27.63, 5.7]);
    expect(centimes(r.phases.map(p => p.pct))).toBe(10000);
    expect(r).toMatchObject({ totalPct: 100, complete: true });
  });

  it('répartit les montants au centime, sans écart avec le total ni de plus d’un centime par phase', () => {
    const r = repartirParPhase(24795, phases(...CONTRAT));
    expect(centimes(r.phases.map(p => p.montant))).toBe(2479500);
    expect(r.totalMontant).toBe(24795);
    r.phases.forEach((p, i) => expect(Math.abs(p.montant - 247.95 * CONTRAT[i])).toBeLessThan(0.01));
  });

  it('ne touche pas à des pourcentages déjà ronds', () => {
    const r = repartirParPhase(1000, phases(10, 12, 14, 18, 7, 7, 25, 7));
    expect(r.phases.map(p => p.pct)).toEqual([10, 12, 14, 18, 7, 7, 25, 7]);
    expect(r.phases.map(p => p.montant)).toEqual([100, 120, 140, 180, 70, 70, 250, 70]);
  });

  it('ramène trois tiers saisis à 33,33 % à un total de 100 %', () => {
    const r = repartirParPhase(100, phases(33.33, 33.33, 33.33));
    expect(r.phases.map(p => p.pct)).toEqual([33.34, 33.33, 33.33]);
    expect(r.totalMontant).toBe(100);
  });

  it('ne force pas à 100 % une répartition incomplète ou dépassée', () => {
    expect(repartirParPhase(1000, phases(20, 30))).toMatchObject({ totalPct: 50, totalMontant: 500, complete: false });
    expect(repartirParPhase(1000, phases(60, 60))).toMatchObject({ totalPct: 120, totalMontant: 1200, complete: false });
  });

  it('compte pour 0 un pourcentage absent ou illisible', () => {
    expect(repartirParPhase(1000, phases(null, 'abc', '100')).phases.map(p => p.montant)).toEqual([0, 0, 1000]);
    expect(repartirParPhase(1000, phases(0, 0))).toMatchObject({ totalPct: 0, totalMontant: 0, complete: false });
  });
});

describe('arrondirAuPlusFortReste', () => {
  it('ne perd pas d’unité sur une imprécision flottante', () => {
    expect(arrondirAuPlusFortReste([0.57 * 100, 0.43 * 100], 100)).toEqual([57, 43]);
  });
});

describe('formatPourcentage', () => {
  it('écrit la virgule et deux décimales au plus', () => {
    expect(formatPourcentage(10.964710627142567)).toBe('10,96\u00a0%');
    expect(formatPourcentage(12)).toBe('12\u00a0%');
  });
});
