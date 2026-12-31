import { describe, expect, it } from 'vitest';
import {
  aireBrute, calculerForme, ecartControle, longueurBrute, metresParUnite, seCroise, totauxPoste,
  uniteDuPoste, validerForme, type FormeMetre, type PageEchelle, type PosteMetre,
} from '../metreGeometrie';

// Calage : 100 unités de page = 5 m, soit 0,05 m par unité.
const ECHELLE = 0.05;
const carre = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }]; // 5 m x 5 m
const poste = (extra: Partial<PosteMetre> = {}): PosteMetre => ({ id: 'p', type: 'surface', ...extra });
const forme = (extra: Partial<FormeMetre> = {}): FormeMetre => ({ id: 'f', posteId: 'p', pageId: 'g', nature: 'ajout', points: carre, ...extra });
const pages: PageEchelle[] = [{ id: 'g', metresParUnite: ECHELLE }];

describe('échelle', () => {
  it('déduit les mètres par unité de deux points et d’une cote', () => {
    expect(metresParUnite({ a: { x: 10, y: 10 }, b: { x: 110, y: 10 }, distanceM: 5 })).toBeCloseTo(0.05);
  });
  it('refuse des points confondus ou une cote nulle', () => {
    expect(metresParUnite({ a: { x: 1, y: 1 }, b: { x: 1, y: 1 }, distanceM: 5 })).toBeNull();
    expect(metresParUnite({ a: { x: 0, y: 0 }, b: { x: 10, y: 0 }, distanceM: 0 })).toBeNull();
    expect(metresParUnite({ a: { x: 0, y: 0 }, b: { x: 10, y: 0 }, distanceM: Number.NaN })).toBeNull();
  });
  it('mesure l’écart en % avec une cote de contrôle', () => {
    expect(ecartControle(ECHELLE, { a: { x: 0, y: 0 }, b: { x: 0, y: 200 }, distanceM: 10 })).toBeCloseTo(0);
    expect(ecartControle(ECHELLE, { a: { x: 0, y: 0 }, b: { x: 0, y: 200 }, distanceM: 10.2 })).toBeCloseTo(1.96, 1);
  });
});

describe('géométrie', () => {
  it('calcule aire et longueur', () => {
    expect(aireBrute(carre)).toBe(10000);
    expect(aireBrute([...carre].reverse())).toBe(10000);
    expect(longueurBrute(carre, false)).toBe(300);
    expect(longueurBrute(carre, true)).toBe(400);
  });
  it('détecte un contour qui se croise', () => {
    expect(seCroise(carre)).toBe(false);
    expect(seCroise([{ x: 0, y: 0 }, { x: 100, y: 100 }, { x: 100, y: 0 }, { x: 0, y: 100 }])).toBe(true);
  });
});

describe('formes', () => {
  it('mesure une surface avec son périmètre', () => {
    expect(calculerForme(poste(), forme(), ECHELLE)).toEqual({ valeur: 25, longueur: 20, points: 4 });
  });
  it('compte une déduction en négatif', () => {
    expect(calculerForme(poste(), forme({ nature: 'deduction' }), ECHELLE)?.valeur).toBe(-25);
  });
  it('donne une surface de mur quand le poste linéaire porte une hauteur', () => {
    const mur = poste({ type: 'lineaire', hauteur: 2.5 });
    const ligne = forme({ points: [{ x: 0, y: 0 }, { x: 100, y: 0 }] });
    expect(calculerForme(mur, ligne, ECHELLE)?.valeur).toBe(12.5);
    // Ouverture : sa largeur tracée et sa propre hauteur.
    expect(calculerForme(mur, { ...ligne, nature: 'deduction', hauteur: 2 }, ECHELLE)?.valeur).toBe(-10);
  });
  it('applique le coefficient du poste', () => {
    expect(calculerForme(poste({ coefficient: 1.1 }), forme(), ECHELLE)?.valeur).toBeCloseTo(27.5);
  });
  it('compte les points sans avoir besoin d’échelle', () => {
    const c = poste({ type: 'comptage' });
    expect(calculerForme(c, forme({ points: [{ x: 1, y: 1 }, { x: 2, y: 2 }] }), null)?.valeur).toBe(2);
  });
  it('ne rend rien pour une surface sans échelle', () => {
    expect(calculerForme(poste(), forme(), null)).toBeNull();
  });
});

describe('validation', () => {
  const page = { largeur: 1000, hauteur: 800 };
  it('exige assez de points selon le type', () => {
    expect(validerForme(poste(), forme({ points: carre.slice(0, 2) }), page).ok).toBe(false);
    expect(validerForme(poste({ type: 'lineaire' }), forme({ points: carre.slice(0, 2) }), page).ok).toBe(true);
    expect(validerForme(poste({ type: 'comptage' }), forme({ points: carre.slice(0, 1) }), page).ok).toBe(true);
  });
  it('refuse un point hors de la page, un contour croisé et une déduction de comptage', () => {
    expect(validerForme(poste(), forme({ points: [{ x: 0, y: 0 }, { x: 5000, y: 0 }, { x: 0, y: 10 }] }), page).ok).toBe(false);
    expect(validerForme(poste(), forme({ points: [{ x: 0, y: 0 }, { x: 100, y: 100 }, { x: 100, y: 0 }, { x: 0, y: 100 }] }), page).ok).toBe(false);
    expect(validerForme(poste({ type: 'comptage' }), forme({ nature: 'deduction' }), page).ok).toBe(false);
  });
});

describe('totaux d’un poste', () => {
  it('additionne par page et arrondit à 2 décimales', () => {
    const vide = forme({ id: 'f2', nature: 'deduction', points: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 20 }, { x: 0, y: 20 }] });
    expect(totauxPoste(poste(), [forme(), vide], pages))
      .toEqual({ total: 24, unite: 'm²', parPage: { g: 24 }, pagesSansEchelle: [], negatif: false });
  });
  it('signale les pages sans échelle au lieu de les compter pour 0', () => {
    const t = totauxPoste(poste(), [forme({ pageId: 'x' })], [{ id: 'x', metresParUnite: null }]);
    expect(t.pagesSansEchelle).toEqual(['x']);
    expect(t.parPage).toEqual({});
  });
  it('donne l’unité selon le type et la hauteur', () => {
    expect(uniteDuPoste(poste())).toBe('m²');
    expect(uniteDuPoste(poste({ type: 'lineaire' }))).toBe('ml');
    expect(uniteDuPoste(poste({ type: 'lineaire', hauteur: 2.5 }))).toBe('m²');
    expect(uniteDuPoste(poste({ type: 'comptage' }))).toBe('u');
  });
});
