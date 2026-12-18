import { describe, expect, it } from 'vitest';
import {
  codeVerdict, controlerTitulaire, lireListing, motifVerdict, normaliserLot, normaliserNom, normaliserSecteur, siretExploitable,
  type TitulaireListing,
} from '../accordCadreTitulaires';

const LISTING: TitulaireListing[] = [
  { entreprise_nom: 'DESSA', siret: '11111111111111', lot: '5', secteur: 'LN10' },
  { entreprise_nom: 'TECHNIPLAFOND SAS', siret: '22222222222222', lot: '5', secteur: 'LN10' },
  { entreprise_nom: 'STAN', siret: '33333333333333', lot: '6', secteur: 'LN10' },
  { entreprise_nom: 'ECO BAT', siret: '44444444444444', lot: '7', secteur: 'LN20' },
  { entreprise_nom: 'GEA', siret: '', lot: '7', secteur: 'LN10' },
  { entreprise_nom: 'MULTI', siret: '', lot: '2', secteur: '' },
];

describe('normalisation', () => {
  it('ignore la casse, les accents, la ponctuation et la forme juridique', () => {
    expect(normaliserNom('S.A.R.L. Électricité Dupont & Fils')).toBe('electricite dupont et fils');
    expect(normaliserNom('TECHNIPLAFOND SAS')).toBe('techniplafond');
    expect(normaliserNom('  eco-bat  ')).toBe('eco bat');
  });
  it('garde le nom quand il ne reste que la forme juridique', () => {
    expect(normaliserNom('SAS')).toBe('sas');
  });
  it('ne retient un SIRET que sur 14 chiffres', () => {
    expect(siretExploitable('123 456 789 01234')).toBe('12345678901234');
    expect(siretExploitable('123456789')).toBe('');
    expect(siretExploitable(null)).toBe('');
  });
  it('rend le même lot pour « Lot 05 », « 5 » et « 05 - Plâtrerie »', () => {
    expect(normaliserLot('Lot 05')).toBe('5');
    expect(normaliserLot('5')).toBe('5');
    expect(normaliserLot('05 - Plâtrerie')).toBe('5');
    expect(normaliserLot('VRD')).toBe('vrd');
  });
  it('normalise le secteur', () => {
    expect(normaliserSecteur('ln 10')).toBe('LN10');
    expect(normaliserSecteur('LN-10')).toBe('LN10');
  });
});

describe('lireListing', () => {
  it('lit les colonnes, éclate plusieurs lots et plusieurs secteurs', () => {
    const lu = lireListing([
      ['Accord-cadre TCE Université de Lorraine'],
      ['Entreprise', 'SIRET', 'Lot(s)', 'Secteur géographique'],
      ['DESSA', '111 111 111 11111', '5, 6', 'LN10'],
      ['ECO BAT', '', 'Lot 7', 'LN10 ; LN20'],
    ]);
    expect(lu.anomalies).toEqual([]);
    expect(lu.titulaires.map(t => `${t.entreprise_nom}|${t.lot}|${t.secteur}`)).toEqual([
      'DESSA|5|LN10', 'DESSA|6|LN10', 'ECO BAT|7|LN10', 'ECO BAT|7|LN20',
    ]);
    expect(lu.titulaires[0].siret).toBe('11111111111111');
  });
  it('signale sans corriger : en-tête absent, entreprise ou lot manquant, SIRET invalide, doublon', () => {
    expect(lireListing([['a', 'b'], ['x', 'y']]).anomalies[0].message).toMatch(/En-tête introuvable/);
    const lu = lireListing([
      ['Entreprise', 'SIRET', 'Lot'],
      ['', '', '5'],
      ['SANSLOT', '', ''],
      ['BADSIRET', '123', '5'],
      ['BADSIRET', '123', '5'],
    ]);
    const messages = lu.anomalies.map(a => a.message).join(' | ');
    expect(messages).toMatch(/Entreprise manquante/);
    expect(messages).toMatch(/Lot manquant/);
    expect(messages).toMatch(/SIRET « 123 » invalide/);
    expect(messages).toMatch(/Doublon/);
    expect(lu.titulaires).toHaveLength(1);
  });
  it('ignore les lignes vides sans anomalie', () => {
    const lu = lireListing([['Entreprise', 'Lot'], ['', ''], ['DESSA', '5']]);
    expect(lu.anomalies).toEqual([]);
    expect(lu.titulaires).toHaveLength(1);
  });
});

describe('controlerTitulaire', () => {
  const ctx = (nom: string, lot: string, secteur: string | null, siret?: string) =>
    ({ listing: LISTING, entreprise: { nom, siret }, lot, secteur });

  it('reconnaît un titulaire du lot dans le secteur, par le nom puis par le SIRET', () => {
    const parNom = controlerTitulaire(ctx('Techniplafond', 'Lot 05', 'LN10'));
    expect(parNom).toMatchObject({ statut: 'titulaire', via: 'nom' });
    const parSiret = controlerTitulaire(ctx('Nom différent', '5', 'LN10', '11111111111111'));
    expect(parSiret).toMatchObject({ statut: 'titulaire', via: 'siret' });
  });
  it('STAN au lot 5 : non titulaire du lot, avec ses lots', () => {
    const v = controlerTitulaire(ctx('STAN', '5', 'LN10'));
    expect(v).toEqual({ statut: 'non_titulaire_lot', via: 'nom', lotsDeLEntreprise: ['6'] });
    expect(codeVerdict(v)).toBe('non_titulaire');
    expect(motifVerdict(v, { lotLibelle: 'lot 5', accordCadre: 'TCE UL' })).toMatch(/non titulaire.*lot 5.*lots 6/);
  });
  it('ECO BAT hors du secteur LN10 : hors secteur', () => {
    const v = controlerTitulaire(ctx('ECO BAT', '7', 'LN10'));
    expect(v).toEqual({ statut: 'hors_secteur', via: 'nom', secteursDeLEntreprise: ['LN20'] });
    expect(codeVerdict(v)).toBe('hors_secteur');
    expect(motifVerdict(v, { lotLibelle: 'lot 7', secteur: 'LN10' })).toMatch(/hors du secteur LN10.*LN20/);
  });
  it('une entreprise absente du listing est non titulaire', () => {
    const v = controlerTitulaire(ctx('INCONNUE SARL', '5', 'LN10'));
    expect(v.statut).toBe('entreprise_inconnue');
    expect(codeVerdict(v)).toBe('non_titulaire');
    expect(motifVerdict(v, { lotLibelle: 'lot 5' })).toMatch(/n'est pas titulaire/);
  });
  it('sans secteur de consultation, le secteur n\'est pas contrôlé ; secteur vide du listing = tous', () => {
    expect(controlerTitulaire(ctx('ECO BAT', '7', null)).statut).toBe('titulaire');
    expect(controlerTitulaire(ctx('MULTI', '2', 'LN99')).statut).toBe('titulaire');
  });
  it('le SIRET l\'emporte sur le nom, et deux SIRET différents ne se rapprochent pas par le nom', () => {
    // Même nom que DESSA mais autre établissement : pas titulaire.
    expect(controlerTitulaire(ctx('DESSA', '5', 'LN10', '99999999999999')).statut).toBe('entreprise_inconnue');
    // SIRET de DESSA saisi sous un autre nom : titulaire.
    expect(controlerTitulaire(ctx('Autre raison sociale', '5', 'LN10', '11111111111111')).statut).toBe('titulaire');
  });
  it('sans listing, aucun verdict bloquant et aucun motif', () => {
    const v = controlerTitulaire({ listing: [], entreprise: { nom: 'X' }, lot: '5' });
    expect(v.statut).toBe('sans_listing');
    expect(codeVerdict(v)).toBeNull();
    expect(motifVerdict(v, { lotLibelle: 'lot 5' })).toBeNull();
  });
  it('un titulaire conforme n\'a pas de motif', () => {
    const v = controlerTitulaire(ctx('DESSA', '5', 'LN10'));
    expect(motifVerdict(v, { lotLibelle: 'lot 5' })).toBeNull();
  });
});
