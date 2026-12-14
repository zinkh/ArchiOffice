import { describe, it, expect } from 'vitest';
import {
  statutEntreprise, resumeSuivi, couverture, suggererContacts, filtrerEntreprises,
  destinatairesEntreprise, completerEmailsContact, completerTelephoneContact, telephoneEntreprise, radicauxMetier, todayIso, listeAPlat, SANS_LOT, lotsCorrespondants, FILTRES_VIDES, type EntrepriseSuivi,
} from '../actEntreprises';

const ent = (p: Partial<EntrepriseSuivi> = {}): EntrepriseSuivi => ({
  id: 'e', nom: 'Dupont SARL', lots_ids: [], envoyer_dce: true, ...p,
});
const TODAY = '2026-10-02';

describe('statutEntreprise', () => {
  it('à envoyer quand le DCE est prévu mais pas encore transmis', () => {
    expect(statutEntreprise(ent(), TODAY)).toBe('a_envoyer');
  });
  it('hors envoi quand le DCE n\'est pas prévu', () => {
    expect(statutEntreprise(ent({ envoyer_dce: false }), TODAY)).toBe('hors_envoi');
  });
  it('DCE envoyé tant que la relance n\'est pas atteinte', () => {
    expect(statutEntreprise(ent({ dce_transmis_le: '2026-09-20', relance_le: '2026-10-10' }), TODAY)).toBe('dce_envoye');
  });
  it('à relancer quand la date de relance est atteinte sans offre', () => {
    expect(statutEntreprise(ent({ dce_transmis_le: '2026-09-20', relance_le: '2026-10-02' }), TODAY)).toBe('a_relancer');
  });
  it('l\'offre reçue l\'emporte sur la relance', () => {
    expect(statutEntreprise(ent({ dce_transmis_le: '2026-09-20', relance_le: '2026-09-25', offre_recue_le: '2026-09-30' }), TODAY)).toBe('offre_recue');
  });
  it('« ne répond pas » l\'emporte sur tout', () => {
    expect(statutEntreprise(ent({ ne_repond_pas: true, offre_recue_le: '2026-09-30' }), TODAY)).toBe('sans_reponse');
  });
});

describe('statutEntreprise : remise déposée sur le portail', () => {
  it('« Offre déposée » tant que l’architecte ne l’a pas traitée', () => {
    expect(statutEntreprise(ent({ dce_transmis_le: '2026-09-20', depot_recu_le: '2026-10-01T09:00:00Z' }), TODAY)).toBe('offre_deposee');
  });
  it('passe avant « À relancer » : une entreprise qui a répondu ne se relance pas', () => {
    expect(statutEntreprise(ent({ dce_transmis_le: '2026-09-20', relance_le: '2026-09-25', depot_recu_le: '2026-10-01T09:00:00Z' }), TODAY)).toBe('offre_deposee');
  });
  it('« Offre reçue » l’emporte une fois l’offre intégrée, « Ne répond pas » reste prioritaire', () => {
    expect(statutEntreprise(ent({ offre_recue_le: '2026-10-02', depot_recu_le: '2026-10-01T09:00:00Z' }), TODAY)).toBe('offre_recue');
    expect(statutEntreprise(ent({ ne_repond_pas: true, depot_recu_le: '2026-10-01T09:00:00Z' }), TODAY)).toBe('sans_reponse');
  });
  it('« Offre hors ArchiOffice » se déduit de la case, après le dépôt à traiter et l’offre reçue', () => {
    expect(statutEntreprise(ent({ offre_hors_archioffice: true, dce_transmis_le: '2026-09-01', relance_le: '2026-09-02' }), TODAY)).toBe('offre_hors');
    expect(statutEntreprise(ent({ offre_hors_archioffice: true, offre_recue_le: '2026-10-02' }), TODAY)).toBe('offre_recue');
    expect(statutEntreprise(ent({ offre_hors_archioffice: true, depot_recu_le: '2026-10-01T09:00:00Z' }), TODAY)).toBe('offre_deposee');
    expect(resumeSuivi([ent({ id: '1', offre_hors_archioffice: true })], TODAY).parStatut.offre_hors).toBe(1);
  });
  it('apparaît dans le résumé', () => {
    const r = resumeSuivi([ent({ id: '1', depot_recu_le: '2026-10-01T09:00:00Z' })], TODAY);
    expect(r.parStatut.offre_deposee).toBe(1);
  });
});

describe('resumeSuivi', () => {
  it('compte chaque statut', () => {
    const r = resumeSuivi([ent({ id: '1' }), ent({ id: '2', offre_recue_le: '2026-09-30' }), ent({ id: '3', ne_repond_pas: true })], TODAY);
    expect(r.total).toBe(3);
    expect(r.parStatut.a_envoyer).toBe(1);
    expect(r.parStatut.offre_recue).toBe(1);
    expect(r.parStatut.sans_reponse).toBe(1);
  });
});

describe('couverture', () => {
  const lots = [
    { id: 'l1', lot_number: '01', lot_title: 'Gros œuvre' },
    { id: 'l2', lot_number: '02', lot_title: 'Charpente bois' },
  ];
  it('signale les lots sous le minimum, sans compter « ne répond pas »', () => {
    const es = [
      ent({ id: 'a', lots_ids: ['l1'] }), ent({ id: 'b', lots_ids: ['l1'] }), ent({ id: 'c', lots_ids: ['l1'] }),
      ent({ id: 'd', lots_ids: ['l2'] }), ent({ id: 'x', lots_ids: ['l2'], ne_repond_pas: true }),
    ];
    const c = couverture(es, lots);
    expect(c.lotsInsuffisants.map(x => [x.lot.id, x.nb])).toEqual([['l2', 1]]);
  });
  it('liste les entreprises sans lot (y compris lot supprimé) et sans email', () => {
    const es = [ent({ id: 'a', lots_ids: ['disparu'] }), ent({ id: 'b', lots_ids: ['l1'], email: 'b@x.fr' })];
    const c = couverture(es, lots);
    expect(c.sansLot.map(e => e.id)).toEqual(['a']);
    expect(c.sansEmail.map(e => e.id)).toEqual(['a']);
  });
  it('ne réclame pas l\'email d\'une entreprise déjà servie', () => {
    const c = couverture([ent({ dce_transmis_le: '2026-09-01' })], lots);
    expect(c.sansEmail).toHaveLength(0);
  });
});

describe('suggererContacts', () => {
  const lot = { id: 'l2', lot_number: '02', lot_title: 'CHARPENTE BOIS' };
  const contacts = [
    { id: '1', company_name: 'Bois & Fils', corps_etat: ['Charpente - Ossature bois'] },
    { id: '2', company_name: 'Menuiseries Lorraines', corps_etat: ['Menuiseries intérieures'] },
    { id: '3', company_name: 'Charpentes de l\'Est', corps_etat: ['Charpente métallique'] },
    { id: '4', company_name: 'Déjà là', corps_etat: ['Charpente bois'] },
  ];
  it('classe par recoupement avec l\'intitulé du lot et exclut les déjà consultés', () => {
    const r = suggererContacts(lot, contacts, new Set(['4']));
    expect(r.map(c => c.id)).toEqual(['1', '3']);
  });
  it('rapproche singulier et pluriel', () => {
    expect([...radicauxMetier('Menuiserie')]).toEqual([...radicauxMetier('Menuiseries')]);
  });
  it('ne suggère rien pour un lot sans mot significatif', () => {
    expect(suggererContacts({ id: 'x', lot_number: '9', lot_title: 'Lot 9' }, contacts, new Set())).toEqual([]);
  });
});

describe('filtrerEntreprises', () => {
  const es = [
    ent({ id: 'a', nom: 'Étanchéité Générale', email: 'contact@etanch.fr' }),
    ent({ id: 'b', nom: 'Dupont', offre_recue_le: '2026-09-30' }),
  ];
  it('cherche sans tenir compte de la casse ni des accents, dans le nom et l\'email', () => {
    expect(filtrerEntreprises(es, { ...FILTRES_VIDES, recherche: 'etancheite' }, TODAY).map(e => e.id)).toEqual(['a']);
    expect(filtrerEntreprises(es, { ...FILTRES_VIDES, recherche: 'ETANCH.FR' }, TODAY).map(e => e.id)).toEqual(['a']);
  });
  it('filtre par statut', () => {
    expect(filtrerEntreprises(es, { ...FILTRES_VIDES, statut: 'offre_recue' }, TODAY).map(e => e.id)).toEqual(['b']);
  });
});

describe('todayIso', () => {
  it('formate en heure locale', () => {
    expect(todayIso(new Date(2026, 9, 2, 0, 30))).toBe('2026-10-02');
  });
});

describe('listeAPlat', () => {
  const lots = [{ id: 'l1', lot_number: '01', lot_title: 'Gros œuvre' }, { id: 'l2', lot_number: '02', lot_title: 'Charpente' }];
  const es = [
    ent({ id: 'b', nom: 'Zinc & Fils', lots_ids: ['l1', 'l2'] }),
    ent({ id: 'a', nom: 'étanchéité Est', lots_ids: ['l2'] }),
    ent({ id: 'v', nom: '', lots_ids: [] }),
    ent({ id: 'c', nom: 'Bati', lots_ids: ['disparu'] }),
  ];
  it('rend chaque entreprise une seule fois, triée par nom, les noms vides en dernier', () => {
    expect(listeAPlat(es, '', lots).map(e => e.id)).toEqual(['c', 'a', 'b', 'v']);
  });
  it('filtre par appartenance à un lot', () => {
    expect(listeAPlat(es, 'l2', lots).map(e => e.id)).toEqual(['a', 'b']);
  });
  it('« sans lot » retient aussi les entreprises dont le lot a été supprimé', () => {
    expect(listeAPlat(es, SANS_LOT, lots).map(e => e.id)).toEqual(['c', 'v']);
  });
  it('ne modifie pas la liste d\'origine', () => {
    const avant = es.map(e => e.id);
    listeAPlat(es, '', lots);
    expect(es.map(e => e.id)).toEqual(avant);
  });
});

describe('lotsCorrespondants', () => {
  const lots = [
    { id: 'l1', lot_number: '01', lot_title: 'Gros-oeuvre - VRD - Espaces verts' },
    { id: 'l2', lot_number: '02', lot_title: 'CHARPENTE BOIS' },
    { id: 'l3', lot_number: '05', lot_title: 'Menuiseries intérieures' },
  ];
  it('propose les lots dont l\'intitulé recoupe un corps d\'état', () => {
    expect(lotsCorrespondants(['Charpente - Ossature bois'], lots)).toEqual(['l2']);
    expect(lotsCorrespondants(['Menuiserie - Fermeture'], lots)).toEqual(['l3']);
  });
  it('plusieurs corps d\'état, plusieurs lots', () => {
    expect(lotsCorrespondants(['Charpente', 'Menuiseries intérieures'], lots).sort()).toEqual(['l2', 'l3']);
  });
  it('rien quand aucun corps d\'état ne recoupe un lot', () => {
    expect(lotsCorrespondants(['Électricité'], lots)).toEqual([]);
    expect(lotsCorrespondants([], lots)).toEqual([]);
  });
});

describe('destinatairesEntreprise', () => {
  it('met l\'e-mail du contact en premier puis les adresses supplémentaires, sans doublon', () => {
    expect(destinatairesEntreprise({ email: 'a@x.fr', emails_supplementaires: 'b@x.fr; A@x.fr, c@x.fr  d@x.fr' }))
      .toEqual(['a@x.fr', 'b@x.fr', 'c@x.fr', 'd@x.fr']);
  });
  it('ignore ce qui n\'est pas une adresse et gère l\'absence d\'e-mail du contact', () => {
    expect(destinatairesEntreprise({ emails_supplementaires: 'compta, b@x.fr' })).toEqual(['b@x.fr']);
    expect(destinatairesEntreprise({})).toEqual([]);
  });
});

describe('completerEmailsContact', () => {
  it('place les adresses saisies dans les emplacements libres de la fiche', () => {
    expect(completerEmailsContact({}, { email: 'a@x.fr', emails_supplementaires: 'b@x.fr, c@x.fr' }))
      .toEqual({ email_work: 'a@x.fr', email: 'b@x.fr', email_home: 'c@x.fr' });
  });
  it('n\'écrase ni ne duplique une adresse déjà présente (casse ignorée)', () => {
    expect(completerEmailsContact({ email_work: 'A@x.fr' }, { email: 'a@x.fr' })).toBeNull();
    expect(completerEmailsContact({ email_work: 'a@x.fr' }, { email: 'a@x.fr', emails_supplementaires: 'b@x.fr' }))
      .toEqual({ email: 'b@x.fr' });
  });
  it('laisse le surplus sur la ligne quand la fiche est pleine', () => {
    expect(completerEmailsContact(
      { email: '1@x.fr', email_work: '2@x.fr', email_home: '3@x.fr', email_other: '4@x.fr' },
      { email: '5@x.fr' },
    )).toBeNull();
  });
});

describe('completerEmailsContact : adresse corrigée', () => {
  it('remplace l\'ancienne adresse là où elle se trouve sur la fiche', () => {
    expect(completerEmailsContact(
      { email_work: 'faute@x.fr', email: 'faute@x.fr', email_other: 'autre@x.fr' },
      { email: 'bon@x.fr', emails_supplementaires: 'autre@x.fr' },
      ['faute@x.fr', 'autre@x.fr'],
    )).toEqual({ email_work: 'bon@x.fr' });
  });
  it('garde l\'ancienne adresse quand elle est seulement supprimée de la ligne', () => {
    expect(completerEmailsContact({ email_work: 'a@x.fr' }, { email: '' }, ['a@x.fr'])).toBeNull();
  });
  it('sans ancienne adresse sur la fiche, la nouvelle va dans un emplacement libre', () => {
    expect(completerEmailsContact({ email_work: 'a@x.fr' }, { email: 'b@x.fr' }, ['z@x.fr']))
      .toEqual({ email: 'b@x.fr' });
  });
});

describe('completerTelephoneContact', () => {
  it('place le numéro dans phone_work et phone quand la fiche n\'en a pas', () => {
    expect(completerTelephoneContact({}, ' 03 29 58 37 99 ')).toEqual({ phone_work: '03 29 58 37 99', phone: '03 29 58 37 99' });
  });

  it('remplace le champ qui porte le numéro affiché', () => {
    const contact = { phone_work: '', phone_mobile: '06 00 00 00 01', phone: '06 00 00 00 01' };
    const patch = completerTelephoneContact(contact, '06 00 00 00 02');
    expect(patch).toEqual({ phone_mobile: '06 00 00 00 02', phone: '06 00 00 00 02' });
    expect(telephoneEntreprise({ contact_id: 'c' }, [{ id: 'c', ...contact, ...patch }])).toBe('06 00 00 00 02');
  });

  it('ne touche pas à phone quand il porte un autre numéro', () => {
    expect(completerTelephoneContact({ phone_work: '01', phone: '02' }, '03')).toEqual({ phone_work: '03' });
  });

  it('rend null quand le numéro est inchangé ou vide', () => {
    expect(completerTelephoneContact({ phone_work: '01 02 03 04 05' }, ' 01 02 03 04 05 ')).toBeNull();
    expect(completerTelephoneContact({ phone_work: '01 02 03 04 05' }, '   ')).toBeNull();
  });
});
