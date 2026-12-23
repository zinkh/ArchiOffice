import { describe, expect, it } from 'vitest';
import { empilerMois, graduations, pasEtiquettes } from '../graphiqueHonoraires';
import type { LigneMois, StatutEcheance } from '../honorairesPlanning';

const ligne = (mois: string, paye: number, facture: number, prevu: number): LigneMois =>
  ({ mois, paye, facture, prevu, total: paye + facture + prevu, cumul: 0 });
const TOUTES = new Set<StatutEcheance>(['paye', 'facture', 'prevu']);

describe('empilerMois', () => {
  it('empile encaissé, facturé puis à facturer, et cumule', () => {
    const [a, b] = empilerMois([ligne('2026-01', 100, 50, 25), ligne('2026-02', 0, 0, 10)], TOUTES, 'montant');
    expect(a.segments.map(s => [s.cle, s.bas, s.haut])).toEqual([['paye', 0, 100], ['facture', 100, 150], ['prevu', 150, 175]]);
    expect([a.total, a.cumul, a.sommet]).toEqual([175, 175, 175]);
    expect(b.cumul).toBe(185);
  });

  it('replie une série masquée et la retire du total et du cumul', () => {
    const [a] = empilerMois([ligne('2026-01', 100, 50, 25)], new Set<StatutEcheance>(['paye', 'prevu']), 'montant');
    expect(a.segments[1]).toEqual({ cle: 'facture', montant: 0, bas: 100, haut: 100 });
    expect([a.total, a.cumul]).toEqual([125, 125]);
  });

  it('rapporte chaque mois à 100 % et laisse un mois vide à zéro', () => {
    const [a, vide] = empilerMois([ligne('2026-01', 60, 20, 20), ligne('2026-02', 0, 0, 0)], TOUTES, 'part');
    expect(a.segments.map(s => s.haut)).toEqual([60, 80, 100]);
    expect(a.total).toBe(100);
    expect(vide.sommet).toBe(0);
  });

  it('empile un montant négatif sous zéro', () => {
    const [a] = empilerMois([ligne('2026-01', 100, -40, 20)], TOUTES, 'montant');
    expect(a.segments.map(s => [s.bas, s.haut])).toEqual([[0, 100], [-40, 0], [100, 120]]);
    expect(a.total).toBe(80);
  });
});

describe('graduations', () => {
  it('donne des valeurs rondes qui couvrent le maximum', () => {
    expect(graduations(0, 17300)).toEqual([0, 5000, 10000, 15000, 20000]);
  });
  it('couvre les valeurs négatives et le cas sans donnée', () => {
    expect(graduations(-3000, 9000)).toEqual([-5000, 0, 5000, 10000]);
    expect(graduations(0, 0)).toEqual([0]);
  });
});

it("ne dépasse pas 100 % pour un arrondi flottant", () => {
  expect(graduations(0, 100.00000000000001)).toEqual([0, 50, 100]);
});

describe('pasEtiquettes', () => {
  it('espace les étiquettes quand les mois sont serrés', () => {
    expect(pasEtiquettes(60)).toBe(1);
    expect(pasEtiquettes(20)).toBe(3);
    expect(pasEtiquettes(0)).toBe(1);
  });
});
