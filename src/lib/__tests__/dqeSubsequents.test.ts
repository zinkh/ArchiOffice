// Chapitres de marché subséquent du DQE reliés à l'émission (src/lib/dqeSubsequents.ts).
import { describe, expect, it } from 'vitest';
import { codesMsDuDqe, normaliserCodeMs, positionPlafond, proposerLignesMs } from '../dqeSubsequents';
import type { ArticleBordereau } from '../accordCadre';
import type { BPULot } from '../../types/bpu';

const ligne = (id: string, numero: string, designation: string, quantite: number, prixUnitaire: number, extra: object = {}) =>
  ({ id, numero, designation, unite: 'u', quantite, prixUnitaire, prixTotal: quantite * prixUnitaire, type: 'ouvrage', ...extra });

const lot = (numero: string, chapitres: object[]): BPULot => ({ id: `lot${numero}`, numero, titre: `Lot ${numero}`, chapitres, sousTotal: 0 } as unknown as BPULot);
const chapitre = (id: string, msCode: string | undefined, lignes: object[], extra: object = {}) =>
  ({ id, numero: id, titre: id, lignes, msCode, ...extra });

const articles: ArticleBordereau[] = [
  { articleId: 'a1', numero: '1.1', designation: 'Tranchée', unite: 'ml', prixUnitaire: 40 },
  { articleId: 'a2', numero: '1.2', designation: 'Regard béton', unite: 'u', prixUnitaire: 300 },
];

describe('normaliserCodeMs', () => {
  it('ignore casse et espaces', () => {
    expect(normaliserCodeMs('Ms 1')).toBe(normaliserCodeMs('ms1'));
    expect(normaliserCodeMs(undefined)).toBe('');
  });
});

describe('codesMsDuDqe', () => {
  const lots = [
    lot('01', [
      chapitre('c1', undefined, [ligne('x', '9', 'Accord-cadre', 5, 10)]),
      chapitre('c2', 'Ms1', [ligne('l1', '1.1', 'Tranchée', 100, 38), ligne('l2', '1.2', 'Regard', 0, 300), ligne('t', '', 'Titre', 1, 0, { type: 'titre' })]),
      chapitre('c3', 'ms 1', [ligne('l3', '1.2', 'Regard béton', 2, 300)]),
      chapitre('c4', 'Ms2', [ligne('l4', '2.1', 'Autre', 1, 5)], { cctpOnly: true }),
    ]),
    lot('02', [chapitre('c5', 'Ms2', [ligne('l5', '3.1', 'Dalle', 4, 50)])]),
  ];

  it('réunit les chapitres d\'un même code, sans les chapitres de l\'accord-cadre', () => {
    const codes = codesMsDuDqe(lots);
    expect(codes.map(c => c.code)).toEqual(['Ms1', 'Ms2']);
    expect(codes[0].lignes.map(l => l.id)).toEqual(['l1', 'l3']);
  });
  it('ignore les lignes sans quantité, les titres et les chapitres réservés au CCTP', () => {
    expect(codesMsDuDqe(lots)[1].lignes.map(l => l.id)).toEqual(['l5']);
  });
  it('se limite au lot du marché quand il est donné', () => {
    expect(codesMsDuDqe(lots, '2').map(c => c.code)).toEqual(['Ms2']);
    expect(codesMsDuDqe(lots, '2')[0].lignes.map(l => l.id)).toEqual(['l5']);
    expect(codesMsDuDqe(lots, '99')).toEqual([]);
  });
  it('un DQE absent donne une liste vide', () => {
    expect(codesMsDuDqe(undefined)).toEqual([]);
  });
});

describe('proposerLignesMs', () => {
  const dqe = [
    { id: 'zz', numero: '1.1', designation: 'Tranchée', unite: 'ml', quantite: 100, prixUnitaire: 38 },
    { id: 'yy', numero: 'X', designation: 'Regard béton', unite: 'u', quantite: 2, prixUnitaire: 300 },
    { id: 'ww', numero: '1.2', designation: 'Autre nom', unite: 'u', quantite: 1, prixUnitaire: 300 },
    { id: 'vv', numero: '7.7', designation: 'Hors bordereau', unite: 'u', quantite: 3, prixUnitaire: 20 },
  ];

  it('rapproche par numéro puis par désignation, aux prix du bordereau, en additionnant un même article', () => {
    const p = proposerLignesMs(articles, dqe, { libre: false });
    expect(p.lignes).toEqual([
      expect.objectContaining({ articleId: 'a1', quantite: 100, prixUnitaire: 40 }),
      expect.objectContaining({ articleId: 'a2', quantite: 3, prixUnitaire: 300 }),
    ]);
    expect(p.totalHT).toBe(4900);
  });
  it('signale les lignes sans article et les prix du DQE qui diffèrent du bordereau', () => {
    const p = proposerLignesMs(articles, dqe, { libre: false });
    expect(p.nonRapprochees.map(l => l.id)).toEqual(['vv']);
    expect(p.prixDifferents.map(x => [x.ligne.id, x.prixBordereau])).toEqual([['zz', 40]]);
  });
  it('sans bordereau figé, une ligne sans article reste une ligne libre au prix du DQE', () => {
    const p = proposerLignesMs(articles, dqe, { libre: true });
    expect(p.nonRapprochees).toEqual([]);
    expect(p.lignes.at(-1)).toMatchObject({ designation: 'Hors bordereau', prixUnitaire: 20, quantite: 3 });
  });
  it('rapproche d\'abord par identifiant', () => {
    const p = proposerLignesMs(articles, [{ id: 'a2', numero: '1.1', designation: 'x', unite: 'u', quantite: 1, prixUnitaire: 1 }], { libre: false });
    expect(p.lignes[0].articleId).toBe('a2');
  });
});

describe('positionPlafond', () => {
  it('compare le total prévu au reste disponible', () => {
    expect(positionPlafond(1000, null)).toBe('sans_plafond');
    expect(positionPlafond(1000, 1000)).toBe('dans_le_reste');
    expect(positionPlafond(1000.01, 1000)).toBe('depasse_le_reste');
  });
});
