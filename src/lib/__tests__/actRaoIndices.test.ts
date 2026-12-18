import { describe, expect, it } from 'vitest';
import { comparerRecapitulatifs, prochainIndice } from '../actRaoIndices';
import type { LigneClassementRecap, LigneRecapitulatif, Recapitulatif } from '../actRecapitulatif';

const offre = (plus: Partial<LigneClassementRecap> = {}): LigneClassementRecap => ({
  entrepriseId: 'a', nom: 'DIMEY TP', montantHT: 40000, statut: 'retenue', rang: 1, ...plus,
});

const lot = (plus: Partial<LigneRecapitulatif> = {}): LigneRecapitulatif => ({
  lotId: 'l1', lot: '01 VRD', statut: 'attribue', estimationHT: 45000,
  retenue: { entrepriseId: 'a', nom: 'DIMEY TP', montantHT: 40000, rang: 1, directe: false },
  ecartEstimationEuros: -5000, ecartEstimationPct: -11.1,
  classement: [offre(), offre({ entrepriseId: 'b', nom: 'GCT', montantHT: 43000, statut: 'classee', rang: 2 })],
  nbOffres: 2, nbIrregulieres: 0, ...plus,
});

const recap = (lignes: LigneRecapitulatif[] = [lot()], plus: Partial<Recapitulatif> = {}): Recapitulatif => ({
  lignes, lotsAttribues: 1, totalLots: lignes.length, tvaPct: 20, totalRetenuHT: 40000, tva: 8000, totalRetenuTTC: 48000,
  totalEstimationAttribuesHT: 45000, ecartEstimationEuros: -5000, ecartEstimationPct: -11.1, lotsInfructueux: [], ...plus,
});

describe('prochainIndice', () => {
  it('commence à A puis suit l\'alphabet', () => {
    expect(prochainIndice([])).toBe('A');
    expect(prochainIndice(['A'])).toBe('B');
    expect(prochainIndice(['A', 'B', 'C'])).toBe('D');
  });
  it('part du plus élevé, quel que soit l\'ordre, et ignore ce qui n\'est pas un indice', () => {
    expect(prochainIndice(['C', 'A'])).toBe('D');
    expect(prochainIndice(['b', '?'])).toBe('C');
  });
  it('rend null quand l\'alphabet est épuisé', () => {
    expect(prochainIndice(['Z'])).toBeNull();
  });
});

describe('comparerRecapitulatifs', () => {
  it('deux récapitulatifs identiques ne donnent aucune différence', () => {
    const c = comparerRecapitulatifs(recap(), recap());
    expect(c.identique).toBe(true);
    expect(c.changements).toEqual([]);
  });

  it('une offre devenue irrégulière : statut, rang, motif, et le lot change d\'attributaire', () => {
    const apres = recap([lot({
      statut: 'en_cours', retenue: null,
      classement: [
        offre({ statut: 'irreguliere', rang: null, motif: 'Hors secteur' }),
        offre({ entrepriseId: 'b', nom: 'GCT', montantHT: 43000, statut: 'classee', rang: 1 }),
      ],
    })], { lotsAttribues: 0, totalRetenuHT: 0, totalRetenuTTC: 0 });
    const c = comparerRecapitulatifs(recap(), apres);
    const champs = c.changements.map(x => `${x.entreprise ?? x.lot}:${x.champ}`);
    expect(champs).toContain('DIMEY TP:Statut');
    expect(champs).toContain('DIMEY TP:Rang');
    expect(champs).toContain('DIMEY TP:Motif');
    expect(champs).toContain('GCT:Rang');
    expect(champs).toContain('01 VRD:Offre retenue');
    expect(champs).toContain('01 VRD:Statut du lot');
    expect(c.changements.find(x => x.champ === 'Rang' && x.entreprise === 'DIMEY TP')).toMatchObject({ avant: '1er', apres: 'hors classement' });
  });

  it('un montant modifié et une offre ajoutée sont signalés', () => {
    const apres = recap([lot({
      classement: [
        offre({ montantHT: 39000 }),
        offre({ entrepriseId: 'b', nom: 'GCT', montantHT: 43000, statut: 'classee', rang: 2 }),
        offre({ entrepriseId: 'c', nom: 'FARON', montantHT: 51000, statut: 'classee', rang: 3 }),
      ],
    })]);
    const c = comparerRecapitulatifs(recap(), apres);
    expect(c.changements.find(x => x.champ === 'Montant HT')).toMatchObject({ entreprise: 'DIMEY TP' });
    expect(c.changements.find(x => x.champ === 'Offre')).toMatchObject({ entreprise: 'FARON', avant: 'absente' });
  });

  it('les totaux et un lot ajouté ou retiré sont signalés', () => {
    const apres = recap([lot(), lot({ lotId: 'l2', lot: '02 GO', statut: 'sans_offre', retenue: null, classement: [] })],
      { totalRetenuHT: 41000, totalRetenuTTC: 49200 });
    const c = comparerRecapitulatifs(recap(), apres);
    expect(c.changements.some(x => x.portee === 'lot' && x.lot === '02 GO' && x.apres === 'présent')).toBe(true);
    expect(c.changements.some(x => x.champ === 'Total retenu HT')).toBe(true);
    const retire = comparerRecapitulatifs(apres, recap());
    expect(retire.changements.some(x => x.lot === '02 GO' && x.apres === 'absent')).toBe(true);
  });
});
