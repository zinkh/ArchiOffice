import { describe, expect, it } from 'vitest';
import {
  aRepondu, dateFr, estimationDuLot, reponseEntreprise, reponsesParLot, syntheseConsultes, syntheseRetenues,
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
    expect(aRepondu({ id: 'h', nom: 'H', offre_hors_archioffice: true }, [])).toBe(true);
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

describe('classement par lot des entreprises consultées', () => {
  const s = syntheseConsultes(entreprises, offres, lots);

  it('regroupe sous chaque lot, une entreprise sur plusieurs lots figurant sous chacun, et range les sans-lot à part', () => {
    const groupes = syntheseConsultes([...entreprises, { id: 'z', nom: 'Zeta' }], offres, lots).parLot;
    expect(groupes.map(g => g.lot)).toEqual(['Lot 01 : Gros oeuvre', 'Lot 02 : Charpente', 'Sans lot assigné']);
    expect(groupes[0].lignes.map(l => l.nom)).toEqual(['alpha Construction', 'Bati SA', 'Cime']);
    expect(groupes[1].lignes.map(l => l.nom)).toEqual(['alpha Construction', 'Delta', 'Echo']);
    expect(groupes[2].lignes.map(l => l.nom)).toEqual(['Zeta']);
  });

  it('les comptes restent ceux des entreprises distinctes', () => {
    expect(s.consultees).toBe(5);
    expect(s.parLot.reduce((n, g) => n + g.lignes.length, 0)).toBe(6);
  });
});

describe('estimation des lots', () => {
  it("prend l'estimation saisie, à défaut l'estimatif du sous-total du comparatif", () => {
    const comparatif = [{ lot_id: 'l2', articles: [{ is_subtotal: true, estimatif: 80000 }] }];
    expect(estimationDuLot('l1', { l1: { estimation_pro_base: 100000 } }, comparatif)).toBe(100000);
    expect(estimationDuLot('l2', {}, comparatif)).toBe(80000);
    expect(estimationDuLot('l3', {}, comparatif)).toBeNull();
    expect(estimationDuLot('l1', { l1: { estimation_pro_base: 0 } })).toBeNull();
  });

  it("rapporte le montant retenu à l'estimation", () => {
    const r = syntheseRetenues(lots, entreprises, offres, [{ lot_id: 'l1', entreprise_id: 'a', montant: 120000 }], { l1: 100000, l2: 50000 });
    expect(r.lignes[0].estimation).toBe(100000);
    expect(r.lignes[0].ecartEstimationPct).toBe(20);
    expect(r.lignes[1].ecartEstimationPct).toBeNull();
    expect(r.totalEstimationAttribues).toBe(100000);
  });

  it("sans estimation sur un lot attribué, aucun total d'estimation n'est avancé", () => {
    const r = syntheseRetenues(lots, entreprises, offres, [{ lot_id: 'l1', entreprise_id: 'a', montant: 120000 }]);
    expect(r.lignes[0].estimation).toBeNull();
    expect(r.totalEstimationAttribues).toBeNull();
  });
});

describe('réponses par lot', () => {
  const r = reponsesParLot(lots, entreprises, offres);

  it('compte, pour chaque lot, qui a répondu, ne répond pas ou reste sans réponse', () => {
    // l1 : Bati et alpha ont une offre, Cime ne répond pas ; l2 : alpha a une offre, Delta sans réponse, Echo DCE non transmis
    expect(r[0]).toMatchObject({ consultees: 3, offres: 2, neRepondPas: 1, sansReponse: 0, dceNonTransmis: 0, aucuneReponse: false });
    expect(r[0].entreprisesAvecOffre).toEqual(['alpha Construction', 'Bati SA']);
    expect(r[1]).toMatchObject({ consultees: 3, offres: 1, neRepondPas: 0, sansReponse: 1, dceNonTransmis: 1, aucuneReponse: false });
  });

  it('signale un lot sans aucune réponse, y compris sans entreprise consultée', () => {
    const lots3 = [...lots, { id: 'l3', lot_number: '03', lot_title: 'Couverture' }];
    const sans = reponsesParLot(lots3, entreprises, []);
    expect(sans.every(l => l.aucuneReponse)).toBe(true);
    expect(sans[2]).toMatchObject({ consultees: 0, offres: 0, aucuneReponse: true });
  });

  it('une réception datée sans offre saisie vaut réponse sur les lots de l\'entreprise', () => {
    const recu = reponsesParLot(lots, [{ id: 'q', nom: 'Q', lots_ids: ['l1'], offre_recue_le: '2026-04-01' }], []);
    expect(recu[0]).toMatchObject({ offres: 1, aucuneReponse: false });
  });
});
