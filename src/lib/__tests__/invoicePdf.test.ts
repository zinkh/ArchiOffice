import { describe, expect, it } from 'vitest';
import { construireFacturePdf, montantFacture, totauxFacture, type FacturePdfDonnees } from '../invoicePdf';
import { configParDefaut, normaliserConfig } from '../documentModels';

const donnees: FacturePdfDonnees = {
  invoice_number: 'FAC-2026-012',
  invoice_type: 'standard',
  issue_date: '2026-12-18',
  due_date: '2027-01-17',
  affaire_invoice_number: '26014-ACO-02',
  currency: 'EUR',
  items: [
    { description: 'Mission APS', quantity: 1, unit_price: 1250.5, vat_rate: 20 },
    { description: 'Frais de reprographie', quantity: 3, unit_price: 10, vat_rate: 10 },
  ],
  seller: { name: 'Atelier Test', address: '1 rue X', siret: '12345678900011', vatNumber: 'FR00123456789', iban: 'FR76 0000', bic: 'AGRIFRPP' },
  buyer: { name: 'Commune de Y', address: 'Place de la mairie', siret: '98765432100022' },
};

/** Texte brut du PDF (jsPDF n'y compresse pas les flux ; les caractères y sont en Latin-1, comme les chaînes JS). */
const texte = (pdf: any): string => pdf.output();

describe('totauxFacture', () => {
  it('ventile la TVA par taux', () => {
    const t = totauxFacture(donnees.items);
    expect(t.net).toBeCloseTo(1280.5);
    expect(t.tva).toEqual([
      { taux: 10, base: 30, montant: 3 },
      { taux: 20, base: 1250.5, montant: expect.closeTo(250.1, 5) },
    ]);
    expect(t.gross).toBeCloseTo(1533.6);
  });

  it('écrit les montants avec des espaces insécables', () => {
    expect(montantFacture(1234.5)).toBe('1\u00a0234,50\u00a0€');
  });
});

describe('construireFacturePdf', () => {
  it('imprime le titre, les colonnes et les conditions du modèle standard', async () => {
    const pdf = await construireFacturePdf(donnees, { agencyName: 'Atelier Test' }, configParDefaut('facture'));
    const t = texte(pdf);
    expect(t).toContain('Facture N° FAC-2026-012');
    expect(t).toContain('Désignation');
    expect(t).toContain('Mission APS');
    expect(t).toContain('P1|1');
    expect(t).toContain('trois fois le taux');
    expect(t).not.toContain('Arrêtée la présente');
  });

  it('suit les réglages du modèle : titre, libellés, colonnes, total en lettres', async () => {
    const config = normaliserConfig('facture', 'moderne', {
      titre: "Note d'honoraires",
      colonnes: [{ id: 'designation', libelle: 'Prestation' }, { id: 'tva', visible: false }],
      notes: 'Merci pour votre confiance',
    });
    const pdf = await construireFacturePdf(donnees, { agencyName: 'Atelier Test' }, config);
    const t = texte(pdf);
    expect(t).toContain("Note d'honoraires N° FAC-2026-012");
    expect(t).toContain('Prestation');
    expect(t).not.toContain('(TVA)');
    expect(t).toContain('Merci pour votre confiance');
    expect(t).toContain('Arrêtée la présente facture');
  });
});

describe('titreFacture pour un avoir', () => {
  it('titre « Avoir » quel que soit le titre du modèle', async () => {
    const { titreFacture } = await import('../invoicePdf');
    expect(titreFacture({ titre: 'Facture', titreAcompte: "Facture d'acompte" }, 'avoir')).toBe('Avoir');
  });
});
