import { describe, expect, it } from 'vitest';
import { construireFacturePdf, type FacturePdfDonnees } from '../invoicePdf';
import { conditionsReglement, dateEpure, montantEpure, nombreEpure, piedDePageEpure } from '../invoicePdfEpure';
import { configParDefaut, normaliserConfig } from '../documentModels';

// Données de la facture F-2026-24, celle dont la disposition épurée reprend la mise en page.
const donnees: FacturePdfDonnees = {
  invoice_number: 'F-2026-24',
  invoice_type: 'acompte',
  issue_date: '2026-12-18',
  due_date: '2026-12-18',
  currency: 'EUR',
  items: [{ description: "Note d'honoraires NH-02, acompte sur honoraires APS", quantity: 1, unit_price: 1982, vat_rate: 20 }],
  phases: [
    { phase_id: 'esq', phase_name: 'Esquisse', avancement_pct: 0, montant_phase: 0 },
    { phase_id: 'aps', phase_name: 'A.P.S.', avancement_pct: 100, montant_phase: 1251.73 },
    { phase_id: 'apd', phase_name: 'A.P.D.', avancement_pct: 50, montant_phase: 730.27 },
  ],
  projectName: 'Modification de façades et création de mezzanine',
  projectAddress: '2 Rue Edith Piaf 54270 Essey-lès-Nancy',
  seller: { name: 'Atelier Test', phone: '0600000000', email: 'contact@exemple.fr', address: "23 Bd de l'Europe\n54500 VANDOEUVRE", iban: 'FR76 0000', bic: 'CRLYFRPP' },
  buyer: { name: 'SARL CLIENT', address: '15 Allée X\n54420 SAULXURES' },
};
const reglages = { agencyName: 'Atelier Test', siret: '102 663 416 00018', ape: '7111Z', oaNumber: 'S26332', vatNumber: 'FR31102663416' };
const texte = (pdf: any): string => pdf.output();

describe('formats de la disposition épurée', () => {
  it('écrit les montants et les dates comme la facture d’origine', () => {
    expect(nombreEpure(1982)).toBe('1.982,00');
    expect(nombreEpure(2378.4)).toBe('2.378,40');
    expect(nombreEpure(1234567.891)).toBe('1.234.567,89');
    expect(montantEpure(2378.4)).toBe('€2.378,40');
    expect(montantEpure(-10)).toBe('-€10,00');
    expect(dateEpure('2026-12-18')).toBe('18.12.2026');
    expect(dateEpure(undefined)).toBe('');
  });

  it('déduit les conditions de règlement de l’échéance', () => {
    expect(conditionsReglement('2026-12-18', '2026-12-18')).toBe('Payable à réception');
    expect(conditionsReglement('2026-12-18', '2027-01-17')).toBe('Paiement à 30 jours');
    expect(conditionsReglement('2026-12-18', undefined)).toBe('Payable à réception');
  });

  it('compose le pied de page sur deux lignes', () => {
    const config = configParDefaut('facture', 'epure');
    expect(piedDePageEpure(reglages, config)).toEqual([
      'SIRET 102 663 416 00018 | Code APE 7111Z | Inscription OA S26332',
      'Atelier Test - TVA Intracommunautaire : FR31102663416',
    ]);
    expect(piedDePageEpure(reglages, { ...config, piedDePageTexte: 'SARL au capital de 1 000 €' })[1]).toBe('SARL au capital de 1 000 €');
  });
});

describe('construireFacturePdf, disposition épurée', () => {
  it('reprend les blocs de la facture F-2026-24', async () => {
    const config = normaliserConfig('facture', 'epure', { texteBancaire: 'Titulaire du Compte : ATELIER TEST' });
    const t = texte(await construireFacturePdf(donnees, reglages, config));
    for (const attendu of [
      'FACTURE', 'N° de facture F-2026-24', 'Solde exigible', 'Date de facture :', '18.12.2026',
      'Payable à réception', 'Facturer à', 'SARL CLIENT', 'Expédier à', 'Article & Description', 'Quantité',
      '1.982,00', '396,40', '2.378,40', 'Sous-total', 'Avancement par phase :', 'Synthèse des taxes', 'TVA 20% \\(20%\\)',
      'Coordonnées Bancaires', 'IBAN : FR76 0000', 'Code B.I.C : CRLYFRPP', 'Titulaire du Compte : ATELIER TEST',
      'Conditions de paiement', "TVA exigible d", 'Code APE 7111Z', 'P1|',
    ]) expect(t).toContain(attendu);
  });

  it('suit les blocs et le montant HT quand ils sont coupés', async () => {
    const config = normaliserConfig('facture', 'epure', {
      montantLigneTtc: false, blocs: { syntheseTaxes: false, expedierA: false, detailAffaire: false },
    });
    const t = texte(await construireFacturePdf(donnees, reglages, config));
    expect(t).not.toContain('Synthèse des taxes');
    expect(t).not.toContain('Expédier à');
    expect(t).not.toContain('Modification de façades');
    // Montant de la ligne et sous-total en HT ; le solde reste TTC.
    expect(t).toContain('Sous-total');
    expect(t).toContain('2.378,40');
  });

  it('les bases à bandeau gardent leur mise en page', async () => {
    const t = texte(await construireFacturePdf(donnees, reglages, configParDefaut('facture', 'classique')));
    expect(t).not.toContain('Synthèse des taxes');
    expect(t).toContain('Destinataire'.toUpperCase());
  });
});
