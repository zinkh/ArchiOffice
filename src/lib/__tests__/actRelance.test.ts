import { describe, expect, it } from 'vitest';
import { construireBrouillonRelance, lotsARelancer, titulairesDuLot } from '../actRelance';
import type { LigneRecapitulatif } from '../actRecapitulatif';

const ligne = (lotId: string, statut: LigneRecapitulatif['statut'], classement: LigneRecapitulatif['classement'] = []): LigneRecapitulatif => ({
  lotId, lot: `Lot ${lotId}`, statut, estimationHT: null, retenue: null, ecartEstimationEuros: null, ecartEstimationPct: null,
  classement, nbOffres: classement.length, nbIrregulieres: 0,
});

const listing = [
  { entreprise_nom: 'DESSA', siret: '12345678901234', lot: '5', secteur: 'LN10' },
  { entreprise_nom: 'S.A.R.L. Techniplafond', lot: 'Lot 05', secteur: '' },
  { entreprise_nom: 'Autre secteur', lot: '5', secteur: 'LS20' },
  { entreprise_nom: 'Plombier', lot: '7', secteur: 'LN10' },
  { entreprise_nom: 'DESSA', siret: '12345678901234', lot: '5', secteur: 'LN10' },
];

describe('relance des lots infructueux', () => {
  it('ne propose que les lots non attribués, jamais un lot attribué ou en cours', () => {
    const r = lotsARelancer({
      lignes: [ligne('a', 'attribue'), ligne('b', 'en_cours'), ligne('c', 'infructueux'), ligne('d', 'sans_offre')],
      listing, entreprises: [], numeroDuLot: id => (id === 'c' ? '5' : '7'),
    });
    expect(r.map(l => l.lotId)).toEqual(['c', 'd']);
  });

  it('retient les titulaires du lot et du secteur, sans doublon', () => {
    const t = titulairesDuLot(listing, '5', 'LN10');
    expect(t.map(x => x.entreprise_nom)).toEqual(['DESSA', 'S.A.R.L. Techniplafond']);
  });

  it('retrouve les adresses de l\u2019entreprise consultée par SIRET puis par nom, sans rien inventer', () => {
    const [lot] = lotsARelancer({
      lignes: [ligne('c', 'infructueux', [{ entrepriseId: 'e2', nom: 'Techniplafond', montantHT: 10, statut: 'irreguliere' as never, rang: null }])],
      listing, secteur: 'LN10', numeroDuLot: () => '5',
      entreprises: [
        { id: 'e1', nom: 'Dessa SAS', siret: '123 456 789 01234', email: 'a@dessa.fr', emails_supplementaires: 'b@dessa.fr' },
        { id: 'e2', nom: 'Techniplafond', email: 'contact@tp.fr' },
      ],
    });
    expect(lot.destinataires[0]).toMatchObject({ nom: 'DESSA', entrepriseId: 'e1', emails: ['a@dessa.fr', 'b@dessa.fr'], aRepondu: false });
    expect(lot.destinataires[1]).toMatchObject({ entrepriseId: 'e2', emails: ['contact@tp.fr'], aRepondu: true });
  });

  it('un titulaire inconnu des entreprises consultées reste sans adresse', () => {
    const [lot] = lotsARelancer({ lignes: [ligne('c', 'a_relancer')], listing, numeroDuLot: () => '5', entreprises: [] });
    expect(lot.destinataires.every(d => d.emails.length === 0 && d.entrepriseId === null)).toBe(true);
  });

  it('le brouillon cite le lot, le motif et laisse la date à préciser sans date limite', () => {
    const b = construireBrouillonRelance({ projectName: 'IUT de Longwy', lot: '5 Plâtrerie', statut: 'infructueux' });
    expect(b.objet).toContain('IUT de Longwy');
    expect(b.corps).toContain('lot déclaré infructueux');
    expect(b.corps).toContain('date de remise à préciser');
    expect(b.corps + b.objet).not.toContain('\u2014');
  });
});
