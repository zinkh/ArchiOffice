import { describe, expect, it } from 'vitest';
import {
  aRepondu, dateFr, reponseEntreprise, syntheseConsultes, syntheseRetenues,
  type AttributionRao, type EntrepriseRao, type LotRao, type OffreRao,
} from '../actRaoSynthese';

const lots: LotRao[] = [
  { id: 'l1', lot_number: '01', lot_title: 'Gros oeuvre' },
  { id: 'l2', lot_number: '02', lot_title: 'Charpente' },
];

const entreprises: EntrepriseRao[] = [
  { id: 'a', nom: 'Bati SA', lots_ids: ['l1'], dce_transmis_le: '2026-03-02' },
  { id: 'b', nom: 'alpha Construction', lots_ids: ['l1', 'l2'], dce_transmis_le: '2026-03-02' },
  { id: 'c', nom: 'Cime', lots_ids: ['l1'], dce_transmis_le: '2026-03-02', ne_repond_pas: true },
  { id: 'd', nom: 'Delta', lots_ids: ['l2'], dce_transmis_le: '2026-03-02' },
  { id: 'e', nom: 'Echo', lots_ids: ['l2'] },
];

const offres: OffreRao[] = [
  { lot_id: 'l1', entreprise_id: 'a', montant_base: 120000, conforme: true },
  { lot_id: 'l1', entreprise_id: 'b', montant_base: 100000, conforme: true },
  { lot_id: 'l2', entreprise_id: 'b', montant_base: 50000, conforme: false },
];

describe('dateFr', () => {
  it('met la date au format français et tolère le vide', () => {
    expect(dateFr('2026-03-02')).toBe('02/03/2026');
    expect(dateFr(undefined)).toBe('-');
  });
});

describe('réponse des entreprises', () => {
  it('une offre saisie, une réception datée ou un dépôt valent réponse', () => {
    expect(aRepondu(entreprises[0], offres)).toBe(true);
    expect(aRepondu({ id: 'z', nom: 'Z', offre_recue_le: '2026-04-01' }, [])).toBe(true);
    expect(aRepondu({ id: 'z', nom: 'Z', depot_recu_le: '2026-04-01' }, [])).toBe(true);
    expect(aRepondu(entreprises[3], offres)).toBe(false);
  });

  it('distingue ne répond pas, sans réponse et DCE non transmis', () => {
    expect(reponseEntreprise(entreprises[2], offres)).toBe('ne_repond_pas');
    expect(reponseEntreprise(entreprises[3], offres)).toBe('sans_reponse');
    expect(reponseEntreprise(entreprises[4], offres)).toBe('dce_non_transmis');
  });
});

describe('syntheseConsultes', () => {
  const s = syntheseConsultes(entreprises, offres, lots);

  it('liste toutes les entreprises consultées, classées par nom sans tenir compte de la casse', () => {
    expect(s.lignes.map(l => l.nom)).toEqual(['alpha Construction', 'Bati SA', 'Cime', 'Delta', 'Echo']);
  });

  it('compte celles qui ont répondu et le taux de réponse', () => {
    expect(s.consultees).toBe(5);
    expect(s.ayantRepondu).toBe(2);
    expect(s.sansReponse).toBe(3);
    expect(s.tauxReponse).toBe(40);
  });

  it('rapporte les lots consultés et les lots chiffrés', () => {
    const alpha = s.lignes[0];
    expect(alpha.lots).toBe('01, 02');
    expect(alpha.lotsAvecOffre).toBe('01, 02');
    expect(alpha.dceTransmisLe).toBe('02/03/2026');
    expect(s.lignes[3].lotsAvecOffre).toBe('-');
  });

  it('ne divise pas par zéro sans entreprise', () => {
    expect(syntheseConsultes([], [], lots).tauxReponse).toBeNull();
  });
});

describe('syntheseRetenues', () => {
  it("rapproche l'entreprise retenue du moins-disant", () => {
    const attributions: AttributionRao[] = [{ lot_id: 'l1', entreprise_id: 'a', montant: 120000 }];
    const s = syntheseRetenues(lots, entreprises, offres, attributions);
    const l1 = s.lignes[0];
    expect(l1.retenue).toBe('Bati SA');
    expect(l1.moinsDisant).toEqual({ nom: 'alpha Construction', montant: 100000 });
    expect(l1.rang).toBe(2);
    expect(l1.ecartMoinsDisantPct).toBe(20);
    expect(l1.consultees).toBe(3);
    expect(l1.offres).toBe(2);
    expect(s.lotsAttribues).toBe(1);
    expect(s.totalRetenuHT).toBe(120000);
  });

  it('signale un lot non attribué et ignore une offre non conforme pour le moins-disant', () => {
    const s = syntheseRetenues(lots, entreprises, offres, []);
    const l2 = s.lignes[1];
    expect(l2.retenue).toBeNull();
    expect(l2.montant).toBeNull();
    expect(l2.moinsDisant).toBeNull();
    expect(s.lotsAttribues).toBe(0);
    expect(s.totalRetenuHT).toBe(0);
  });

  it("une attribution directe sans offre n'a ni rang ni écart", () => {
    const s = syntheseRetenues(lots, entreprises, offres, [{ lot_id: 'l2', entreprise_id: 'd', montant: 42000, directe: true }]);
    const l2 = s.lignes[1];
    expect(l2.directe).toBe(true);
    expect(l2.rang).toBeNull();
    expect(l2.ecartMoinsDisantPct).toBeNull();
    expect(s.totalRetenuHT).toBe(42000);
  });

  it('une offre partielle ne fait pas le prix', () => {
    const partielle: OffreRao[] = [
      { lot_id: 'l1', entreprise_id: 'a', montant_base: 20000, conforme: true, partielle: true },
      { lot_id: 'l1', entreprise_id: 'b', montant_base: 100000, conforme: true },
    ];
    const s = syntheseRetenues(lots, entreprises, partielle, []);
    expect(s.lignes[0].moinsDisant?.nom).toBe('alpha Construction');
  });
});
