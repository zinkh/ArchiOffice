import { describe, expect, it } from 'vitest';
import { cumulGroupement, montantGroupementNote, pctCumulGroupement } from '../noteHonorairesCumul';
import { contratDeLAffaire, missionDe, missionsAcompte } from '../acompteMissions';
import { honorairesDuContrat } from '../conventionsMoe';

const note = {
  montant_ht: 600, cotraitants_facturation: [{ montant_ht: 300 }],
  sous_traitants_facturation: [{ montant_ht: 100, payeur: 'moa' }, { montant_ht: 50, payeur: 'agence' }, { montant_ht: 20 }],
};

describe('cumul des notes d\'honoraires', () => {
  it('compte l\'équipe entière, sans compter deux fois un sous-traitant réglé par un membre', () => {
    expect(montantGroupementNote(note)).toBe(1000);
    expect(cumulGroupement([note, { montant_ht: 0.1 }, { montant_ht: 0.2 }])).toBe(1000.3);
  });
  it('atteint 100 % quand toute l\'équipe a facturé, et reste borné', () => {
    expect(pctCumulGroupement([note], 1000)).toBe(100);
    expect(pctCumulGroupement([note], 4000)).toBe(25);
    expect(pctCumulGroupement([note, note], 1000)).toBe(100);
    expect(pctCumulGroupement([note], 0)).toBe(0);
  });
});

describe('missions d\'un acompte', () => {
  const types = [{ id: 'projet', name: 'Projet', default_pct: 18 }];
  const contrat = { missions_list: [{ id: 'pro', name: 'PRO', pct: 20, incluse: true }, { id: 'det', name: 'DET', pct: 30, incluse: false }], cotraitants: [{ fee_pct: 40 }] };
  it('suit le contrat et la part de l\'agence', () => {
    const missions = missionsAcompte(contrat, 10000, types);
    expect(missions).toEqual([{ id: 'pro', name: 'PRO', montant: 1200 }]);
    // Ancien identifiant des factures d'acompte.
    expect(missionDe(missions, 'projet')?.montant).toBe(1200);
  });
  it('reprend les pourcentages types sans contrat', () => {
    expect(missionsAcompte(undefined, 10000, types)[0].montant).toBe(1800);
  });
  it('préfère le contrat signé de l\'affaire', () => {
    const contrats = [{ id: 1, project_id: 'a', status: 'Brouillon' }, { id: 2, project_id: 'a', status: 'Signé' }, { id: 3, project_id: 'b', status: 'Signé' }];
    expect(contratDeLAffaire(contrats, 'a')?.id).toBe(2);
    expect(contratDeLAffaire(contrats, undefined)).toBeUndefined();
  });
});

it('honoraires d\'un contrat au pourcentage', () => {
  expect(honorairesDuContrat({ mode_honoraires: 'pourcentage', budget_previsionnel: 200000, taux_honoraires: 10 })).toBe(20000);
});
