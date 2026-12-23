import { describe, expect, it } from 'vitest';
import { empilerMois, graduations, lignesGantt, pasEtiquettes } from '../graphiqueHonoraires';
import type { AffairePrevue, MissionPrevue } from '../previsionnelMissions';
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

describe('lignesGantt', () => {
  const MOIS = ['2026-01', '2026-02', '2026-03', '2026-04'];
  const m = (code: string, debut: string | null, fin: string | null, ...reglements: [string, number, StatutEcheance][]): MissionPrevue =>
    ({ id: code, code, nom: code, pct: 10, montant: 0, debut, fin, reglements: reglements.map(([mois, montant, statut]) => ({ mois, montant, statut })) });
  const a = (project_id: string, ...missions: MissionPrevue[]): AffairePrevue => ({ project_id, source: 'calcul', honoraires: 0, missions, aCompleter: null });

  it('somme les missions par mois, affaires triées par premier règlement', () => {
    const lignes = lignesGantt([
      a('b', m('ESQ', null, null, ['2026-03', 10, 'prevu'])),
      a('a', m('ESQ', '2026-01', '2026-01', ['2026-01', 5, 'paye']), m('APS', '2026-01', '2026-02', ['2026-01', 7, 'facture'], ['2026-02', 3, 'prevu'])),
    ], MOIS, TOUTES);
    expect(lignes.map(l => [l.project_id, l.total, l.debut, l.fin])).toEqual([['a', 15, 0, 1], ['b', 10, 2, 2]]);
    expect(lignes[0].cellules[0]).toEqual({ index: 0, mois: '2026-01', total: 12, segments: [{ cle: 'paye', montant: 5 }, { cle: 'facture', montant: 7 }] });
    expect(lignes[0].missions.map(x => [x.mission.code, x.total])).toEqual([['ESQ', 5], ['APS', 10]]);
  });

  it('borne la barre de durée à la période et garde une mission en cours sans règlement affiché', () => {
    const [l] = lignesGantt([a('a', m('ESQ', '2026-02', '2026-03', ['2026-03', 10, 'prevu']), m('DET', '2025-06', '2028-01'), m('AOR', '2028-01', '2028-02'))], MOIS, TOUTES);
    expect(l.missions.map(x => [x.mission.code, x.debut, x.fin])).toEqual([['ESQ', 1, 2], ['DET', 0, 3]]);
    expect([l.debut, l.fin]).toEqual([0, 3]);
  });

  it('étend la barre aux règlements faits hors des dates de la mission', () => {
    const [l] = lignesGantt([a('a', m('ESQ', '2026-02', '2026-02', ['2026-04', 10, 'facture']))], MOIS, TOUTES);
    expect([l.missions[0].debut, l.missions[0].fin]).toEqual([1, 3]);
  });

  it('ignore les séries masquées et les mois hors période', () => {
    expect(lignesGantt([a('a', m('ESQ', null, null, ['2026-01', 5, 'paye'])), a('b', m('ESQ', null, null, ['2027-01', 5, 'prevu']))], MOIS, new Set<StatutEcheance>(['prevu']))).toEqual([]);
  });
});
