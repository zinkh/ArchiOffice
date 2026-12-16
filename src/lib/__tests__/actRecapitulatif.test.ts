import { describe, expect, it } from 'vitest';
import { construireRecapitulatif, type EntreeRecapitulatif } from '../actRecapitulatif';

const lots = [
  { id: 'l5', lot_number: '5', lot_title: 'Plâtrerie' },
  { id: 'l7', lot_number: '7', lot_title: 'Électricité' },
  { id: 'l9', lot_number: '9', lot_title: 'Peinture' },
];
const entreprises = [
  { id: 'stan', nom: 'STAN' }, { id: 'dessa', nom: 'DESSA' }, { id: 'tech', nom: 'TECHNIPLAFOND' }, { id: 'gea', nom: 'GEA' },
];

const entree = (plus: Partial<EntreeRecapitulatif> = {}): EntreeRecapitulatif => ({
  lots, entreprises,
  offres: [
    { lot_id: 'l5', entreprise_id: 'stan', montant_base: 40000, conforme: false, motif_nc: 'Non titulaire du lot 5' },
    { lot_id: 'l7', entreprise_id: 'gea', montant_base: 20000, conforme: true, partielle: true },
    { lot_id: 'l7', entreprise_id: 'dessa', montant_base: 30000, conforme: true },
    { lot_id: 'l7', entreprise_id: 'tech', montant_base: 33000, conforme: true },
  ],
  attributions: [{ lot_id: 'l7', entreprise_id: 'dessa', montant: 30000 }],
  synthese: { l7: { estimation_pro_base: 28000 }, l5: { estimation_pro_base: 38000 } },
  ...plus,
});

describe('récapitulatif du RAO', () => {
  const r = construireRecapitulatif(entree());
  const lot = (id: string) => r.lignes.find(l => l.lotId === id)!;

  it('une offre irrégulière est visible avec son motif, sans être classée', () => {
    const l5 = lot('l5');
    expect(l5.classement).toHaveLength(1);
    expect(l5.classement[0]).toMatchObject({ statut: 'irreguliere', rang: null, motif: 'Non titulaire du lot 5' });
    expect(l5.nbIrregulieres).toBe(1);
  });

  it('un lot sans offre régulière est signalé et listé comme infructueux', () => {
    expect(lot('l5').statut).toBe('sans_offre_reguliere');
    expect(lot('l9').statut).toBe('sans_offre');
    expect(r.lotsInfructueux.map(l => l.lotId)).toEqual(['l5']);
  });

  it('une offre partielle n\'est ni classée ni moins-disante', () => {
    const l7 = lot('l7');
    const gea = l7.classement.find(c => c.entrepriseId === 'gea')!;
    expect(gea).toMatchObject({ statut: 'partielle', rang: null });
    expect(l7.classement.map(c => c.nom).slice(0, 2)).toEqual(['DESSA', 'TECHNIPLAFOND']);
    expect(l7.classement[0]).toMatchObject({ statut: 'retenue', rang: 1 });
  });

  it('calcule le total retenu HT, la TVA et le TTC', () => {
    expect(r.lotsAttribues).toBe(1);
    expect(r.totalRetenuHT).toBe(30000);
    expect(r.tvaPct).toBe(20);
    expect(r.totalRetenuTTC).toBe(36000);
  });

  it('écart à l\'estimation des lots attribués, en euros et en pourcentage', () => {
    expect(lot('l7').ecartEstimationEuros).toBe(2000);
    expect(lot('l7').ecartEstimationPct).toBe(7.1);
    expect(r.ecartEstimationEuros).toBe(2000);
    expect(r.ecartEstimationPct).toBe(7.1);
  });

  it('suit la proposition de la maîtrise d\'œuvre : lot infructueux ou à relancer', () => {
    const rr = construireRecapitulatif(entree({ attributions: [], analyses_lots: { l7: { proposition_moe: 'relance' }, l5: { proposition_moe: 'infructueux' } } }));
    expect(rr.lignes.find(l => l.lotId === 'l7')!.statut).toBe('a_relancer');
    expect(rr.lignes.find(l => l.lotId === 'l5')!.statut).toBe('infructueux');
    expect(rr.lotsInfructueux.map(l => l.lotId).sort()).toEqual(['l5', 'l7']);
    expect(rr.totalRetenuHT).toBe(0);
  });

  it('se recalcule : lever l\'irrégularité remet l\'offre au classement', () => {
    const rr = construireRecapitulatif(entree({
      offres: [{ lot_id: 'l5', entreprise_id: 'stan', montant_base: 40000, conforme: true }],
    }));
    expect(rr.lignes.find(l => l.lotId === 'l5')!.statut).toBe('en_cours');
    expect(rr.lignes.find(l => l.lotId === 'l5')!.classement[0]).toMatchObject({ statut: 'classee', rang: 1 });
  });
});
