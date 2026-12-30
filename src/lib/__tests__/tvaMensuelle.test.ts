import { describe, expect, it } from 'vitest';
import { ajouterMois, alertesTva, avecRemboursement, deductionProposee, ligneCa3, moisTva, premierMoisOuvert, ventilationEncaissement, type AchatTva, type DonneesTva, type FactureTva } from '../tvaMensuelle';

const facture = (id: string, x: Partial<FactureTva> = {}): FactureTva => ({ id, status: 'Paid', issue_date: '2026-01-20', amount: 1000, tax_amount: 200, total_amount: 1200, vat_rate: 20, ...x });
const achat = (id: string, x: Partial<AchatTva> = {}): AchatTva => ({ id, date_piece: '2026-02-05', date_deduction: '2026-02-05', montant_ht: 100, montant_tva: 20, taux_deduction: 100, immobilisation: false, ...x });
const donnees = (x: Partial<DonneesTva> = {}): DonneesTva => ({ regime: 'encaissements', factures: [], encaissements: [], achats: [], declarations: [], ...x });
const paiement = (invoice_id: string, date_encaissement: string, montant_ttc = 1200, montant_tva: number | null = null) => ({ id: `p-${invoice_id}-${date_encaissement}`, invoice_id, date_encaissement, montant_ttc, montant_tva });

describe('TVA collectée', () => {
  it('compte la TVA au mois du paiement, pas de la facture', () => {
    const m = moisTva(donnees({ factures: [facture('a')], encaissements: [paiement('a', '2026-02-10')], moisDebut: '2026-01' }), '2026-02');
    expect(m.map(x => [x.mois, x.calcul.aPayer])).toEqual([['2026-01', 0], ['2026-02', 200]]);
  });

  it('compte la TVA au mois de la facture avec l’option pour les débits', () => {
    const m = moisTva(donnees({ regime: 'debits', factures: [facture('a', { status: 'Sent' }), facture('b', { status: 'Draft' })] }), '2026-02');
    expect(m.map(x => x.calcul.aPayer)).toEqual([200, 0]);
  });

  it('répartit un paiement partiel au prorata', () => {
    expect(ventilationEncaissement(facture('a'), paiement('a', '2026-02-10', 600))).toEqual([{ taux: 20, base: 500, tva: 100 }]);
  });

  it('ventile une facture à deux taux', () => {
    const f = facture('a', { amount: 300, tax_amount: 50, total_amount: 350, items: [{ quantity: 1, unit_price: 200, vat_rate: 20 }, { quantity: 1, unit_price: 100, vat_rate: 10 }] as any });
    expect(ventilationEncaissement(f, paiement('a', '2026-02-10', 350)).map(t => [t.taux, t.base, t.tva])).toEqual([[10, 100, 10], [20, 200, 40]]);
  });

  it('prend la TVA saisie sur l’encaissement quand la facture ne la porte pas', () => {
    const f = facture('a', { amount: 1200, tax_amount: 0, total_amount: 1200 });
    const d = donnees({ factures: [f], encaissements: [paiement('a', '2026-02-10', 1200, 200)] });
    expect(moisTva(d, '2026-02')[0].calcul.collectee).toEqual([{ taux: 20, base: 1000, tva: 200 }]);
    expect(alertesTva(d)).toEqual([]);
  });

  it('ignore une facture annulée, et le signale si elle est encaissée', () => {
    const d = donnees({ factures: [facture('a', { status: 'Cancelled' })], encaissements: [paiement('a', '2026-02-10')] });
    expect(moisTva(d, '2026-02')[0].calcul.brute).toBe(0);
    expect(alertesTva(d).map(a => a.motif)).toEqual(['annulee_encaissee']);
  });
});

describe('Alertes', () => {
  it('signale une facture payée sans date et une TVA à 0', () => {
    const nulle = facture('b', { tax_amount: 0, total_amount: 1000 });
    const d = donnees({ factures: [facture('a'), nulle], encaissements: [paiement('b', '2026-02-10', 1000)] });
    expect(alertesTva(d).map(a => [a.facture.id, a.motif, a.montant])).toEqual([['a', 'date_manquante', 1200], ['b', 'tva_nulle', 1000]]);
  });
});

describe('Déductible et crédit', () => {
  it('applique la part déductible et sépare les immobilisations', () => {
    const c = moisTva(donnees({ achats: [achat('a', { montant_tva: 50, taux_deduction: 80 }), achat('b', { montant_tva: 300, immobilisation: true }), achat('c', { taux_deduction: 0 })] }), '2026-02')[0].calcul;
    expect([c.deductibleBiens, c.deductibleImmobilisations, c.credit]).toEqual([40, 300, 340]);
  });

  it('reporte le crédit sur le mois suivant', () => {
    const m = moisTva(donnees({ factures: [facture('a')], encaissements: [paiement('a', '2026-03-02')], achats: [achat('a', { montant_tva: 50 })], creditInitial: 10 }), '2026-03');
    expect(m.map(x => [x.calcul.creditAnterieur, x.calcul.creditReporte, x.calcul.aPayer])).toEqual([[10, 60, 0], [60, 0, 140]]);
  });

  it('un remboursement demandé réduit le crédit reporté, sans le dépasser', () => {
    const c = moisTva(donnees({ achats: [achat('a', { montant_tva: 1000 })] }), '2026-02')[0].calcul;
    expect(avecRemboursement(c, 800).creditReporte).toBe(200);
    expect(avecRemboursement(c, 5000)).toMatchObject({ remboursement: 1000, creditReporte: 0 });
  });

  it('un mois déclaré reste figé et signale une pièce ajoutée après', () => {
    const avant = donnees({ achats: [achat('a', { montant_tva: 50 })] });
    const chiffres = moisTva(avant, '2026-02')[0].calcul;
    const m = moisTva({ ...avant, declarations: [{ mois: '2026-02', chiffres }], achats: [...avant.achats, achat('b', { montant_tva: 30 })] }, '2026-03');
    expect(m[0]).toMatchObject({ ecart: true, declaration: { chiffres: { credit: 50 } }, calcul: { credit: 80 } });
    expect(m[1].calcul.creditAnterieur).toBe(50);
  });
});

describe('Outils', () => {
  it('avance les mois, propose une part déductible et une ligne CA3', () => {
    expect(ajouterMois('2026-01', -1)).toBe('2025-12');
    expect(ajouterMois('2026-12', 1)).toBe('2027-01');
    expect(premierMoisOuvert('2026-01', new Set(['2026-01', '2026-02']))).toBe('2026-03');
    expect(['Hôtel', 'Carburant', 'Fournitures', null].map(deductionProposee)).toEqual([0, 80, 100, 100]);
    expect(['Location de voiture', 'Entretien véhicule', 'Carburant utilitaire', 'Péage', 'Restaurant', 'Location de bureau'].map(deductionProposee)).toEqual([0, 0, 100, 100, 100, 100]);
    expect([20, 10, 5.5, 7].map(ligneCa3)).toEqual(['08', '9B', '09', null]);
  });
});
