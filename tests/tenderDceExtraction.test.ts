// Informations de la candidature lues dans le DCE (server/tenderDceExtraction.ts) : nettoyage de la réponse du
// modèle et règles de remplissage (rien d'écrasé, rien d'inventé, critères à 100 %, spécialités sans doublon).
import { describe, expect, it } from 'vitest';
import { normalizeDceExtraction, planTenderFill, specialtyKey } from '../server/tenderDceExtraction';

describe('normalizeDceExtraction', () => {
  it('garde des valeurs valides et ramène les dates au jour', () => {
    const e = normalizeDceExtraction({
      submission_deadline: '2027-01-12T12:00', submission_time: '12h00', withdrawal_deadline: '2027-01-05',
      mandatory_visit: true, visit_date: '2026-12-15T10:30', type: 'mapa',
      surface: '1 250,5', construction_cost: 3200000, enveloppe_previsionnelle: 180000,
      ville_execution: ' Vandœuvre-lès-Nancy (54) ', exclusivite: 'partielle',
    });
    expect(e).toMatchObject({
      submission_deadline: '2027-01-12', submission_time: '12:00', withdrawal_deadline: '2027-01-05', mandatory_visit: true,
      visit_date: '2026-12-15T10:30', type: 'MAPA', surface: 1250.5, construction_cost: 3200000,
      enveloppe_previsionnelle: 180000, ville_execution: 'Vandœuvre-lès-Nancy (54)', exclusivite: 'partielle',
    });
  });

  it('écarte dates impossibles, nombres négatifs, types et exclusivités inconnus', () => {
    const e = normalizeDceExtraction({
      submission_deadline: '2027-02-31', submission_time: '25:99', visit_date: 'bientôt', type: 'Appel d\'offres', surface: -5,
      construction_cost: 'beaucoup', exclusivite: 'oui', mandatory_visit: 'oui',
    });
    expect(e).toMatchObject({ submission_deadline: null, submission_time: null, visit_date: null, type: null, surface: null, construction_cost: null, exclusivite: null, mandatory_visit: null });
  });

  it('retire critères sans libellé ou à poids invalide, et spécialités en double (sans casse ni accents)', () => {
    const e = normalizeDceExtraction({
      criteres: [{ label: 'Prix', weight_pct: 40 }, { label: '', weight_pct: 10 }, { label: 'Valeur technique', weight_pct: 'x' }, { label: 'Délais', weight_pct: 150 }],
      specialites: ['Économiste de la construction', 'economiste de la construction', 'Structure', '  ', 12],
    });
    expect(e.criteres).toEqual([{ label: 'Prix', weight_pct: 40 }]);
    expect(e.specialites).toEqual(['Économiste de la construction', 'Structure']);
  });

  it('tolère une réponse vide ou absurde', () => {
    expect(normalizeDceExtraction(undefined).specialites).toEqual([]);
    expect(normalizeDceExtraction('texte').surface).toBeNull();
  });
});

describe('planTenderFill', () => {
  const found = normalizeDceExtraction({
    submission_deadline: '2027-01-12', submission_time: '12:00', mandatory_visit: true, visit_date: '2026-12-15', type: 'MAPA',
    surface: 1200, description: 'Accord cadre de maîtrise d\'œuvre.',
    criteres: [{ label: 'Valeur technique', weight_pct: 60 }, { label: 'Prix', weight_pct: 40 }],
    specialites: ['Structure', 'Fluides'],
  });

  it('remplit uniquement les champs vides', () => {
    const plan = planTenderFill({ submission_deadline: '', surface: 0, description: null, mandatory_visit: false }, found, 0, []);
    expect(plan.patch).toMatchObject({ submission_deadline: '2027-01-12', submission_time: '12:00', surface: 1200, mandatory_visit: true, visit_date: '2026-12-15', type: 'MAPA' });
    expect(plan.filled).toEqual(expect.arrayContaining(['submission_deadline', 'surface', 'mandatory_visit', 'visit_date', 'description', 'criteria', 'specialties']));
    expect(plan.criteria).toHaveLength(2);
    expect(plan.specialties).toEqual(['Structure', 'Fluides']);
  });

  it('n\'écrase jamais une saisie : l\'écart est rapporté', () => {
    const plan = planTenderFill({ submission_deadline: '2027-02-01', surface: 900, type: 'Concours', description: 'Ma description' }, found, 0, []);
    expect(plan.patch.submission_deadline).toBeUndefined();
    expect(plan.patch.surface).toBeUndefined();
    expect(plan.patch.type).toBeUndefined();
    expect(plan.differing.map(d => d.field)).toEqual(expect.arrayContaining(['submission_deadline', 'surface', 'type']));
    expect(plan.differing.find(d => d.field === 'surface')).toMatchObject({ current: '900', found: '1200' });
  });

  it('ne remplace pas une heure déjà saisie et la rapporte si elle diffère', () => {
    const plan = planTenderFill({ submission_time: '17:00' }, found, 0, []);
    expect(plan.patch.submission_time).toBeUndefined();
    expect(plan.differing.find(d => d.field === 'submission_time')).toMatchObject({ current: '17:00', found: '12:00' });
  });

  it('ne décoche jamais la visite et ne signale pas une valeur identique', () => {
    const none = normalizeDceExtraction({ mandatory_visit: false, submission_deadline: '2027-01-12' });
    const plan = planTenderFill({ mandatory_visit: true, submission_deadline: '2027-01-12' }, none, 0, []);
    expect(plan.patch).toEqual({});
    expect(plan.differing).toEqual([]);
  });

  it('ne pose les critères que si la liste est vide et que les poids font 100', () => {
    expect(planTenderFill({}, found, 2, []).criteria).toEqual([]);
    const bad = normalizeDceExtraction({ criteres: [{ label: 'Prix', weight_pct: 40 }, { label: 'Technique', weight_pct: 40 }] });
    const plan = planTenderFill({}, bad, 0, []);
    expect(plan.criteria).toEqual([]);
    expect(plan.criteriaSkipped).toBe(true);
  });

  it('n\'ajoute pas une spécialité déjà présente', () => {
    const plan = planTenderFill({}, found, 0, ['structure ']);
    expect(plan.specialties).toEqual(['Fluides']);
  });
});

describe('specialtyKey', () => {
  it('ignore casse, accents et ponctuation', () => {
    expect(specialtyKey('Économiste, de la Construction')).toBe('economiste de la construction');
  });
});
