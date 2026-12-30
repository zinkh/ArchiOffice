import { describe, expect, it } from 'vitest';
import { appliquerChamps, avecDelais, completerContrat, conditionsDuContrat, conditionsHabituelles, joursEntre, numeroDepuisReference, propositionDuContrat } from '../contratDetails';
import { contratBrouillonDepuisProposition, contratFieldsFromProposal } from '../contratFromProposal';
import type { ContratMOE, Proposal } from '../../types';

const proposition = (extra: Partial<Proposal> = {}): Proposal => ({
  id: 'p1', reference: 'DEVIS-2026-028', ind: 'B', title: 'Rénovation Commune A', status: 'Accepted', type_moa: 'prive', client_id: 'c1',
  description: 'Rénovation complète.', projet_detail: 'Rénovation et extension', adresse_terrain: '1 rue Haute 00000 Commune A',
  cp_ville_terrain: '00000 Commune A', adresse_client: '2 rue Basse', cp_client: '00000', ville_client: 'Commune A',
  email_client: 'client@exemple.test', telephone: '0100000000', ref_cadastrale: 'AB 12', surface_parcelle: '320', zone_plu: 'UB',
  amount: 10000, created_at: '2026-11-01',
  fee_distribution: JSON.stringify({ missions: [
    { id: 'esq', name: 'Esquisse', category: 'Mission base', amount: 4000 },
    { id: 'aps', name: 'APS', category: 'Mission base', amount: 6000 },
    { id: 'opc', name: 'OPC', category: 'Missions complémentaires', amount: 0 },
  ] }),
  planning: JSON.stringify({ dateDebut: '2027-01-04', items: { esq: { duree: 20 }, aps: { duree: 30 } }, custom: [] }),
  ...extra,
} as unknown as Proposal);

describe('reprise de la proposition', () => {
  it('reprend dates, durées, coordonnées et programme', () => {
    const c = contratFieldsFromProposal(proposition());
    expect(c).toMatchObject({ date_debut: '2027-01-04', delai_execution: 50, date_fin: '2027-02-22', adresse_travaux: '1 rue Haute 00000 Commune A' });
    expect(c.missions_list!.map(m => [m.id, m.debut_jours, m.duree_jours])).toEqual([['esq', 0, 20], ['aps', 20, 30], ['opc', undefined, undefined]]);
    expect(c.missions_list![2].incluse).toBe(false);
    expect(c.details).toMatchObject({
      proposition_id: 'p1', proposition_reference: 'DEVIS-2026-028', proposition_indice: 'B', objet: 'Rénovation et extension',
      programme: 'Rénovation complète.', ref_cadastrale: 'AB 12', surface_terrain: 320, zone_plu: 'UB', conditions: { tva_rate: 20 },
      maitre_ouvrage: { type: 'particulier', adresse: '2 rue Basse, 00000 Commune A', telephone: '0100000000', email: 'client@exemple.test' },
    });
  });

  it('sans date de démarrage, garde les durées et n\'invente aucune date', () => {
    const c = contratFieldsFromProposal(proposition({ planning: undefined }));
    expect(c.date_debut).toBeUndefined();
    expect(c.date_fin).toBeUndefined();
    expect(c.delai_execution).toBeGreaterThan(0);
  });

  it('accepte une proposition sans répartition ni planning', () => {
    const c = contratBrouillonDepuisProposition(proposition({ planning: undefined, fee_distribution: undefined }));
    expect(c.numero).toBe('MOE-2026-028');
    expect(c.missions_list!.length).toBeGreaterThan(0);
    expect(c.date_fin).toBeUndefined();
  });

  it('numérote le contrat d\'après la référence', () => {
    expect(numeroDepuisReference('DEVIS-2026-028')).toBe('MOE-2026-028');
    expect(numeroDepuisReference('Devis Martin')).toBeUndefined();
  });
});

describe('completerContrat', () => {
  const champs = contratFieldsFromProposal(proposition());

  it('remplit les champs vides sans toucher aux valeurs saisies', () => {
    const ancien: Partial<ContratMOE> = {
      intitule_projet: 'Intitulé modifié', montant_honoraires: 9000, date_debut: '2027-02-01',
      adresse_travaux: '1 rue Haute 00000 Commune A, 00000 Commune A', cotraitants: [],
      missions_list: [{ id: 'esq', name: 'Esquisse', pct: 40, incluse: true }, { id: 'aps', name: 'APS', pct: 60, incluse: true }],
      details: { programme: '' },
    };
    const c = completerContrat(ancien, champs);
    expect(c).toMatchObject({
      intitule_projet: 'Intitulé modifié', montant_honoraires: 9000, date_debut: '2027-02-01', date_fin: '2027-03-22', delai_execution: 50,
      numero: 'MOE-2026-028', adresse_travaux: '1 rue Haute 00000 Commune A',
    });
    expect(c.missions_list!.map(m => m.duree_jours)).toEqual([20, 30]);
    expect(c.details).toMatchObject({ programme: '', zone_plu: 'UB' });
  });

  it('ne change rien à la seconde ouverture', () => {
    const une = completerContrat({}, champs);
    expect(completerContrat(une, champs)).toEqual(une);
  });
});

describe('appliquerChamps', () => {
  it('remplace le dossier mais garde les conditions saisies', () => {
    const c = appliquerChamps(
      { numero: 'X-1', type_contrat: 'reamenagement' as ContratMOE['type_contrat'], details: { programme: 'Ancien', conditions: { taux_horaire_ht: 90 } } },
      contratFieldsFromProposal(proposition()),
    );
    expect(c).toMatchObject({ numero: 'X-1', type_contrat: 'reamenagement' });
    expect(c.details).toMatchObject({ programme: 'Rénovation complète.', conditions: { taux_horaire_ht: 90, tva_rate: 20 } });
  });
});

describe('avecDelais', () => {
  const c = contratFieldsFromProposal(proposition());

  it('fait suivre la fin quand le début change', () => {
    expect(avecDelais(c, { date_debut: '2027-02-01' })).toMatchObject({ date_fin: '2027-03-22', delai_execution: 50 });
  });

  it('respecte une fin saisie à la main', () => {
    expect(avecDelais({ ...c, date_fin: '2027-12-31' }, { date_debut: '2027-02-01' }).date_fin).toBe('2027-12-31');
  });

  it('compte les jours malgré le changement d\'heure', () => {
    expect(joursEntre('2027-03-27', '2027-03-29')).toBe(2);
  });
});

describe('propositionDuContrat', () => {
  const p = proposition();
  const projets = [{ id: 'a1', source_proposal_id: 'p1' }];

  it('suit le lien enregistré, puis l\'affaire à client et montant égaux', () => {
    expect(propositionDuContrat({ details: { proposition_id: 'p1' } }, [], [p])).toBe(p);
    expect(propositionDuContrat({ project_id: 'a1', client_id: 'c1', montant_honoraires: 10000 }, projets, [p])).toBe(p);
  });

  it('ignore un autre contrat de la même affaire et le choix « aucune »', () => {
    expect(propositionDuContrat({ project_id: 'a1', montant_honoraires: 2500 }, projets, [p])).toBeUndefined();
    expect(propositionDuContrat({ project_id: 'a1', client_id: 'c2' }, projets, [p])).toBeUndefined();
    expect(propositionDuContrat({ project_id: 'a1', details: { proposition_id: '' } }, projets, [p])).toBeUndefined();
  });
});

describe('conditions', () => {
  it('applique les valeurs usuelles selon le maître d\'ouvrage', () => {
    expect(conditionsDuContrat({ type_moa: 'prive' })).toMatchObject({ delai_paiement_jours: 7, tva_rate: 20 });
    expect(conditionsDuContrat({ type_moa: 'public' }).delai_paiement_jours).toBe(30);
    expect(conditionsDuContrat({ type_moa: 'prive', details: { conditions: { delai_paiement_jours: 15 } } }).delai_paiement_jours).toBe(15);
  });

  it('reprend le taux horaire du contrat le plus récent', () => {
    expect(conditionsHabituelles([
      { created_at: '2026-01-01', details: { conditions: { taux_horaire_ht: 70 } } },
      { created_at: '2026-06-01', details: { conditions: { taux_horaire_ht: 90 } } },
      { created_at: '2026-09-01' },
    ])).toEqual({ taux_horaire_ht: 90 });
  });
});
