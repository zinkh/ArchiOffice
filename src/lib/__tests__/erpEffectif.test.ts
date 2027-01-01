import { describe, expect, test } from 'vitest';
import { ERP_NATURES, calculerEffectif, categorieErp, naturesDuType } from '../erpEffectif';
import { formatTypeEtCat, parseTypeEtCat } from '../erp';

const nature = (id: string) => ERP_NATURES.find(n => n.id === id)!;

describe('calculerEffectif', () => {
  test('restaurant adds seated, standing and waiting zones', () => {
    const r = calculerEffectif(nature('N'), { assise: 60, debout: 10, attente: 5 });
    expect(r.public).toBe(95);
  });
  test('J counts residents, one visitor per three residents, and staff apart', () => {
    const r = calculerEffectif(nature('J-ages'), { residents: 21, personnel: 6 });
    expect(r).toMatchObject({ public: 28, personnel: 6, total: 34 });
  });
  test('the largest formula applies', () => {
    const r = calculerEffectif(nature('X-omnisports'), { aire: 800, courts: 0, sp_sieges: 100 });
    expect(r.public).toBe(200);
    expect(r.formule).toContain('1 pers./4 m²');
  });
  test('a declared effectif overrides the public calculation', () => {
    expect(calculerEffectif(nature('W'), { amenages: 100 }, 40).public).toBe(40);
  });
  test('U with beds: patient + visitor per bed, staff one per three beds', () => {
    expect(calculerEffectif(nature('U-avec'), { lits: 30, consult: 1 })).toMatchObject({ public: 68, personnel: 10 });
  });
});

describe('type M (arrêté du 15 novembre 2017)', () => {
  test('une personne pour 3, 6 puis 15 m² de surface de vente', () => {
    expect(calculerEffectif(nature('M-magasin'), { bas: 300 }).public).toBe(100);
    expect(calculerEffectif(nature('M-magasin'), { bas: 300, e2: 60, esup: 30 }).public).toBe(112);
  });
  test('promenoirs : cinq personnes par mètre, comme en type L', () => {
    expect(calculerEffectif(nature('X-polyvalente'), { aire: 100, sp_promenoirs: 4 }).public).toBe(120);
  });
});

describe('categorieErp', () => {
  const cat = (id: string, pub: number, per = 0, niveaux = {}) => categorieErp(nature(id), { public: pub, personnel: per }, niveaux);
  test('la 5e se juge sur le public seul, la suite sur le total', () => {
    expect(cat('N', 199, 5).categorie).toBe(5);
    expect(cat('W', 20, 400).categorie).toBe(5);
    expect(cat('N', 200, 5)).toMatchObject({ categorie: 4 });
    expect(cat('W', 230, 90).categorie).toBe(3); // Exemple publié par Legrand.
    expect(cat('W', 1000, 400).categorie).toBe(2); // Exercice de la DREAL Normandie.
    expect(cat('N', 500).categorie).toBe(3);
  });
  test('restaurant de 184 personnes sur deux niveaux : 5e (exemple publié)', () => { expect(cat('N', 184, 30, { sousSol: 64 }).categorie).toBe(5); });
  test('type W : 100 personnes aux étages', () => { expect(cat('W', 150, 0, { etages: 150 }).categorie).toBe(4); expect(cat('W', 150, 0, { etages: 99 }).categorie).toBe(5); });
  test('sous-sol', () => {
    expect(cat('P', 60, 0, { sousSol: 20 }).categorie).toBe(4);
    expect(cat('R-creche', 40, 0, { sousSol: 5 }).motifs[0]).toMatch(/interdit/);
  });
  test('crèche en étage : un seul niveau, ou un étage en plus', () => {
    expect(cat('R-creche', 19, 5, { etages: 19 }).categorie).toBe(5);
    expect(cat('R-creche', 20, 5, { etages: 20 }).categorie).toBe(4);
    expect(cat('R-creche', 40, 5, { etages: 10 }).categorie).toBe(4);
  });
  test('personnes hébergées : J, U et locaux à sommeil', () => {
    expect(cat('J-ages', 40, 0, { residents: 25 }).categorie).toBe(4);
    expect(cat('J-ages', 32, 10, { residents: 24 }).categorie).toBe(5);
    expect(cat('J-ages', 32, 70, { residents: 24 }).categorie).toBe(4); // Type J : le personnel compte.
    expect(cat('U-avec', 38, 7, { residents: 19 }).categorie).toBe(5);
    expect(cat('U-avec', 40, 7, { residents: 20 }).categorie).toBe(4);
    expect(cat('R-sommeil', 60, 5, { residents: 30 }).categorie).toBe(4);
  });
  test('sans nature ou sans seuil, on ne conclut que si le public dépasse 300', () => {
    expect(categorieErp(undefined, { public: 120, personnel: 0 }).categorie).toBeNull();
    expect(categorieErp(undefined, { public: 20, personnel: 400 }).categorie).toBeNull();
    expect(categorieErp(undefined, { public: 301, personnel: 0 }).categorie).toBe(3);
    expect(cat('PS', 50).categorie).toBeNull();
  });
  test('floating establishments never reach the 5th', () => { expect(cat('EF', 10).categorie).toBe(4); });
  test('seuils identiques au tableau officiel', () => {
    const t = (id: string) => { const s = nature(id).seuils; return [s.sousSol, s.etages, s.total]; };
    expect(Object.fromEntries(['L-reunion', 'L-polyvalente', 'L-multimedia', 'L-spectacle', 'L-cabaret', 'M-magasin', 'N', 'O', 'P', 'R-enseignement', 'S', 'T', 'U-sans', 'V', 'W', 'X-omnisports', 'Y'].map(id => [id, t(id)]))).toEqual({
      'L-reunion': [100, null, 200], 'L-polyvalente': [100, null, 200], 'L-multimedia': [100, null, 200], 'L-cabaret': [20, null, 50], 'L-spectacle': [20, null, 50], 'M-magasin': [100, 100, 200], N: [100, 200, 200], O: [null, null, 100], P: [20, 100, 120], 'R-enseignement': [100, 100, 200],
      S: [100, 100, 200], T: [100, 100, 200], 'U-sans': [null, null, 100], V: [100, 200, 300], W: [100, 100, 200], 'X-omnisports': [100, 100, 200], Y: [100, 100, 200],
    });
  });
});

describe('stored text', () => {
  test('nature survives a round trip', () => {
    const txt = formatTypeEtCat({ code: 'L', nature: 'cabaret', categorie: 5 });
    expect(txt).toBe('L (cabaret) - 5e catégorie');
    expect(parseTypeEtCat(txt)).toEqual({ code: 'L', nature: 'cabaret', categorie: 5 });
  });
  test('every type has at least one nature', () => {
    for (const code of ['J', 'L', 'M', 'N', 'O', 'P', 'R', 'S', 'T', 'U', 'V', 'W', 'X', 'Y', 'PA', 'SG', 'PS', 'GA', 'OA', 'REF', 'CTS', 'EF']) {
      expect(naturesDuType(code).length).toBeGreaterThan(0);
    }
  });
});
