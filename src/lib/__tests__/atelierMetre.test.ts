import { describe, expect, it } from 'vitest';
import { accrocher, contraindreOrtho, formeSousLePoint, lireSaisie, pointsMinimum, ratioPixels, sansDoublons } from '../atelierMetre';

const carre = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }];

describe('accrochage et contrainte', () => {
  it('accroche au sommet le plus proche dans la tolérance, sinon rend le point', () => {
    expect(accrocher({ x: 98, y: 3 }, carre, 5)).toEqual({ x: 100, y: 0 });
    expect(accrocher({ x: 50, y: 3 }, carre, 5)).toEqual({ x: 50, y: 3 });
  });
  it('rend le segment horizontal ou vertical', () => {
    expect(contraindreOrtho({ x: 0, y: 0 }, { x: 100, y: 12 })).toEqual({ x: 100, y: 0 });
    expect(contraindreOrtho({ x: 0, y: 0 }, { x: 12, y: -100 })).toEqual({ x: 0, y: -100 });
  });
});

describe('saisie d’une forme', () => {
  it('retire les points confondus laissés par un double-clic', () => {
    expect(sansDoublons([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10.2, y: 0 }], 1)).toHaveLength(2);
  });
  it('exige un nombre de points selon le type', () => {
    expect([pointsMinimum('surface'), pointsMinimum('lineaire'), pointsMinimum('comptage')]).toEqual([3, 2, 1]);
  });
  it('lit un nombre saisi à la française, refuse le reste', () => {
    expect(lireSaisie('2,50')).toBe(2.5);
    expect(lireSaisie(' 3.2 ')).toBe(3.2);
    for (const v of ['', 'abc', '0', '-1', '2,5 m']) expect(lireSaisie(v)).toBeNull();
  });
});

describe('sélection', () => {
  const formes = [
    { id: 'zone', type: 'surface' as const, points: carre },
    { id: 'trou', type: 'surface' as const, points: [{ x: 10, y: 10 }, { x: 30, y: 10 }, { x: 30, y: 30 }, { x: 10, y: 30 }] },
    { id: 'mur', type: 'lineaire' as const, points: [{ x: 200, y: 0 }, { x: 200, y: 100 }] },
    { id: 'pts', type: 'comptage' as const, points: [{ x: 300, y: 300 }] },
  ];
  it('prend la forme dessinée en dernier sous le point, sinon rien', () => {
    expect(formeSousLePoint(formes, { x: 20, y: 20 }, 4)).toBe('trou');
    expect(formeSousLePoint(formes, { x: 70, y: 70 }, 4)).toBe('zone');
    expect(formeSousLePoint(formes, { x: 202, y: 50 }, 4)).toBe('mur');
    expect(formeSousLePoint(formes, { x: 301, y: 299 }, 4)).toBe('pts');
    expect(formeSousLePoint(formes, { x: 500, y: 500 }, 4)).toBeNull();
  });
});

describe('rendu', () => {
  it('limite la densité de pixels pour qu’un grand plan tienne en mémoire', () => {
    expect(ratioPixels(600, 800, 1, 2)).toBe(2);
    const r = ratioPixels(2384, 3370, 3, 2); // A0 zoomé
    expect(r).toBeLessThan(1);
    expect(2384 * 3370 * 9 * r * r).toBeLessThanOrEqual(16_000_001);
  });
});
