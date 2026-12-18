import { describe, expect, it } from 'vitest';
import { estEnCours, joursOuvresDuMois, listerMois, NON_AFFECTE, planDeCharge } from '../chargeEquipe';

describe('plan de charge', () => {
  it('compte les jours ouvrés du lundi au vendredi', () => {
    expect(joursOuvresDuMois('2026-12')).toHaveLength(23);
    expect(joursOuvresDuMois('2026-02')).toHaveLength(20);
  });

  it('liste les mois, bornes comprises, à cheval sur deux années', () => {
    expect(listerMois('2026-11', '2027-02')).toEqual(['2026-11', '2026-12', '2027-01', '2027-02']);
  });

  it('mesure les jours occupés et le pic de chevauchement par personne et par mois', () => {
    const lignes = planDeCharge([
      { id: '1', assignee_id: 'a', start_date: '2026-12-01', end_date: '2026-12-04' },
      { id: '2', assignee_id: 'a', start_date: '2026-12-03', end_date: '2026-12-07' },
      { id: '3', assignee_id: 'b', start_date: '2026-12-01', end_date: '2026-12-31' },
    ], '2026-12', '2026-12');
    const a = lignes.find(l => l.personne === 'a')!.cellules[0];
    // Du 1er au 7 décembre : lundi 7 compris, soit 1-4 (4 jours) + 7 = 5 jours ouvrés occupés.
    expect(a).toMatchObject({ joursOccupes: 5, pointe: 2 });
    expect(lignes.find(l => l.personne === 'b')!.cellules[0].taux).toBe(1);
  });

  it('ignore les tâches terminées et regroupe les tâches sans personne', () => {
    const lignes = planDeCharge([
      { id: '1', assignee_id: 'a', start_date: '2026-12-01', end_date: '2026-12-31', status: 'done' },
      { id: '2', assignee_id: 'a', start_date: '2026-12-01', end_date: '2026-12-31', progress: 100 },
      { id: '3', assignee_id: null, start_date: '2026-12-01', end_date: '2026-12-02' },
    ], '2026-12', '2026-12');
    expect(lignes.map(l => l.personne)).toEqual([NON_AFFECTE]);
    expect(estEnCours({ status: 'in_progress', progress: 40 })).toBe(true);
  });

  it('place « non affecté » en dernier et classe les autres par charge décroissante', () => {
    const lignes = planDeCharge([
      { id: '1', assignee_id: null, start_date: '2026-12-01', end_date: '2026-12-31' },
      { id: '2', assignee_id: 'peu', start_date: '2026-12-01', end_date: '2026-12-02' },
      { id: '3', assignee_id: 'beaucoup', start_date: '2026-12-01', end_date: '2026-12-31' },
    ], '2026-12', '2026-12');
    expect(lignes.map(l => l.personne)).toEqual(['beaucoup', 'peu', NON_AFFECTE]);
  });
});
