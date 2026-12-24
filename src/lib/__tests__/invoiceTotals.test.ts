import { describe, expect, it } from 'vitest';
import {
  arrondiCentime, lignesConformes, lignesPourEdition, memesLignes, montantsDesLignes, montantsDuHt, montantTtc,
  resoudreMontants, tauxTvaMembre, tauxTvaOu,
} from '../invoiceTotals';

const ligne = (unit_price: number, vat_rate = 20, quantity = 1) => ({ description: 'x', quantity, unit_price, vat_rate });

describe('calcul', () => {
  it('arrondit au centime, avoirs compris', () => {
    expect(arrondiCentime(1.005)).toBe(1.01);
    expect(arrondiCentime(-1.005)).toBe(-1.01);
    expect(arrondiCentime(1111.2)).toBe(1111.2);
    expect(arrondiCentime(undefined)).toBe(0);
  });
  it('ventile la TVA par taux', () => {
    const m = montantsDesLignes([ligne(100), ligne(200, 10), ligne(50, 0)]);
    expect(m).toMatchObject({ net: 350, vat: 40, gross: 390 });
    expect(m.tva.map(t => t.taux)).toEqual([0, 10, 20]);
  });
  it('garde un taux de 0 %', () => {
    expect(tauxTvaOu(0)).toBe(0);
    expect(tauxTvaOu('')).toBe(20);
    expect(montantsDuHt(100, 0).gross).toBe(100);
    expect(tauxTvaMembre({ tva_applicable: false, tva_rate: 20 })).toBe(0);
    expect(tauxTvaMembre({})).toBe(20);
  });
  it('affiche un TTC même sur une facture enregistrée à zéro', () => {
    expect(montantTtc({ amount: 1000, total_amount: 0, vat_rate: 20 })).toBe(1200);
    expect(montantTtc({ amount: 1000, total_amount: 1100, vat_rate: 20 })).toBe(1100);
  });
  it('compare les lignes sans tenir compte de leur ordre', () => {
    expect(memesLignes([ligne(1), ligne(2)], [ligne(2), ligne(1)])).toBe(true);
    expect(memesLignes([ligne(1)], [ligne(2)])).toBe(false);
    expect(lignesConformes(1333.44, [ligne(1043.29)])).toBe(false);
  });
  it('ouvre une facture sans ligne sur son montant et son taux', () => {
    expect(lignesPourEdition({ amount: 500, vat_rate: 0, items: [] }, 'Prestation')[0]).toMatchObject({ unit_price: 500, vat_rate: 0 });
    const items = [ligne(10)];
    expect(lignesPourEdition({ amount: 500, items }, 'Prestation')).toBe(items);
  });
});

describe('resoudreMontants', () => {
  const base = { amount: 100, tax_amount: 20, total_amount: 120, vat_rate: 20 };
  it('création : TVA et TTC déduits du seul montant', () => {
    expect(resoudreMontants({ amount: 1000 })).toMatchObject({ ok: true, amount: 1000, tax_amount: 200, total_amount: 1200, vat_rate: 20 });
  });
  it('création : refuse un montant qui contredit les lignes', () => {
    expect(resoudreMontants({ amount: 90, items: [ligne(100)] })).toMatchObject({ ok: false, status: 400 });
    expect(resoudreMontants({ amount: 100, tax_amount: 0, total_amount: 100 })).toMatchObject({ ok: false, status: 400 });
  });
  it('accepte des totaux non arrondis envoyés par un ancien écran', () => {
    expect(resoudreMontants({ amount: 33.333, tax_amount: 6.6666, total_amount: 39.9996, items: [ligne(11.111, 20, 3)] }))
      .toMatchObject({ ok: true, amount: 33.33, total_amount: 40 });
  });
  it('modifie la ligne unique quand le montant change, totaux recopiés ignorés', () => {
    const r = resoudreMontants({ ...base, amount: 200 }, { ...base, items: [ligne(100)] });
    expect(r).toMatchObject({ ok: true, amount: 200, tax_amount: 40, total_amount: 240, items: [{ quantity: 1, unit_price: 200 }] });
  });
  it('refuse de changer le montant d\'une facture à plusieurs lignes', () => {
    expect(resoudreMontants({ amount: 200 }, { ...base, items: [ligne(50), ligne(50)] })).toMatchObject({ ok: false, status: 409 });
  });
  it('répercute un nouveau taux sur les lignes', () => {
    expect(resoudreMontants({ vat_rate: 0 }, { ...base, items: [ligne(100)] }))
      .toMatchObject({ ok: true, tax_amount: 0, total_amount: 100, vat_rate: 0, items: [{ vat_rate: 0 }] });
  });
  it('ne change jamais le HT en silence quand d\'anciennes lignes divergent', () => {
    expect(resoudreMontants({}, { ...base, items: [ligne(80)] })).toMatchObject({ ok: true, amount: 100, total_amount: 120 });
    expect(resoudreMontants({ vat_rate: 10 }, { ...base, items: [ligne(80)] })).toMatchObject({ ok: true, amount: 100, total_amount: 110 });
  });
});
