import { describe, expect, it } from 'vitest';
import {
  bareme, classerOffres, coefficient, estNotable, montantReference, pointsObtenus, totalPonderations,
  type CritereNote, type OffreNotable,
} from '../actNotation';

// Grille d'un règlement de consultation : prix 60, méthodologie 20 (sur 5, coefficient 4), moyens 10, produits 10.
const grille: CritereNote[] = [
  { id: 'prix', nom: 'Prix des prestations', poids: 60 },
  { id: 'methode', nom: 'Méthodologie', poids: 20 },
  { id: 'moyens', nom: 'Moyens humains et techniques', poids: 10 },
  { id: 'produits', nom: 'Qualité technique des produits', poids: 10 },
];

const offre = (montant: number, notes: Record<string, number>, plus: Partial<OffreNotable> = {}): OffreNotable => ({
  montant_base: montant, conforme: true, notes_criteres: notes, ...plus,
});

describe('barème et coefficient', () => {
  it('5 points par défaut, 100 pour la valeur technique, coefficient = pondération / barème', () => {
    expect(bareme({ id: 'x', nom: 'X', poids: 20 })).toBe(5);
    expect(bareme({ id: 'x', nom: 'X', poids: 20, points_max: 10 })).toBe(10);
    expect(bareme({ id: 'tech', nom: 'Tech', poids: 30, points_max: 5 })).toBe(100);
    expect(coefficient(grille[1])).toBe(4);
    expect(coefficient(grille[2])).toBe(2);
    expect(coefficient({ id: 'tech', nom: 'Tech', poids: 30 })).toBeCloseTo(0.3);
  });

  it('les pondérations de la grille totalisent 100', () => {
    expect(totalPonderations(grille)).toBe(100);
  });
});

describe('points obtenus', () => {
  it("0 tant que rien n'est saisi, jamais au-delà du barème ni négatifs", () => {
    expect(pointsObtenus(grille[1], offre(1000, {}))).toBe(0);
    expect(pointsObtenus(grille[1], offre(1000, { methode: 9 }))).toBe(5);
    expect(pointsObtenus(grille[1], offre(1000, { methode: -2 }))).toBe(0);
    expect(pointsObtenus(grille[1], offre(1000, { methode: 4 }))).toBe(4);
  });

  it('la valeur technique se lit dans note_technique (sur 100)', () => {
    const tech: CritereNote = { id: 'tech', nom: 'Technique', poids: 30 };
    expect(pointsObtenus(tech, { montant_base: 1, conforme: true, note_technique: 80 })).toBe(80);
  });
});

describe("notation et classement d'un lot", () => {
  // Reprise du lot VRD d'un rapport réel : DIMEY (moins-disant), GCT, FARON.
  const dimey = offre(43489.45, { methode: 4, moyens: 5, produits: 4 });
  const gct = offre(47181.38, { methode: 4, moyens: 5, produits: 4 });
  const faron = offre(51802, { methode: 5, moyens: 5, produits: 3 });

  it('note de prix sur la pondération, notes de critères pondérées, total sur 100', () => {
    const [premier] = classerOffres([dimey], grille);
    expect(premier.notePrix).toBe(60);
    expect(premier.criteres.map(c => [c.points, c.coefficient, c.note])).toEqual([[4, 4, 16], [5, 2, 10], [4, 2, 8]]);
    expect(premier.total).toBe(94);
    expect(premier.rang).toBe(1);
  });

  it('classe par total décroissant', () => {
    const l = classerOffres([faron, gct, dimey], grille);
    expect(l.map(x => x.offre)).toEqual([dimey, gct, faron]);
    expect(l.map(x => x.rang)).toEqual([1, 2, 3]);
    expect(l[1].notePrix).toBeCloseTo(55.31, 1); // 43489,45 / 47181,38 x 60
  });

  it("une offre non conforme ou partielle n'est ni notée ni classée, et ne fait pas le prix", () => {
    const nc = offre(30000, { methode: 5 }, { conforme: false });
    const partielle = offre(20000, { methode: 5 }, { partielle: true });
    const l = classerOffres([nc, partielle, dimey], grille);
    expect(l[0].offre).toBe(dimey);
    expect(l[0].notePrix).toBe(60);
    expect(l.slice(1).every(x => x.total === null && x.rang === null && !x.notable)).toBe(true);
    expect(montantReference([nc, partielle, dimey])).toBe(43489.45);
    expect(estNotable(nc)).toBe(false);
  });

  it('deux offres à égalité partagent le même rang', () => {
    const l = classerOffres([offre(1000, { methode: 3 }), offre(1000, { methode: 3 })], grille);
    expect(l.map(x => x.rang)).toEqual([1, 1]);
  });

  it('sans aucune offre notable, aucune note de prix', () => {
    const l = classerOffres([offre(0, {})], grille);
    expect(l[0].notable).toBe(false);
    expect(l[0].notePrix).toBeNull();
  });

  it("la grille par défaut (prix 60, technique 40) donne la même note qu'avant", () => {
    const defaut: CritereNote[] = [{ id: 'prix', nom: 'Prix', poids: 60 }, { id: 'tech', nom: 'Technique', poids: 40 }];
    const [a, b] = classerOffres([
      { montant_base: 100000, conforme: true, note_technique: 80 },
      { montant_base: 120000, conforme: true, note_technique: 90 },
    ], defaut);
    // A : prix 100 x 60 % + 80 x 40 % = 92 ; B : 83,33 x 60 % + 90 x 40 % = 86
    expect(a.total).toBe(92);
    expect(b.total).toBe(86);
  });
});
