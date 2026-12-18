import { describe, expect, it } from 'vitest';
import {
  partAgenceDeMission, partAgenceMission, partCotraitantMission, partsMissionsDeContact,
} from '../repartitionContrat';
import { contratFieldsFromProposal } from '../contratFromProposal';
import type { Proposal } from '../../types';

// Répartition de la proposition qui a révélé le défaut : une part différente
// par mission, que le contrat ramenait à une seule moyenne.
const missions = [
  { id: 'esquisse', name: 'Esquisse', category: 'Mission base', amount: 2500, percentages: { architect: 60, ida: 40 } },
  { id: 'aps', name: 'A.P.S.', category: 'Mission base', amount: 3000, percentages: { architect: 50, ida: 50 } },
  { id: 'apd', name: 'A.P.D.', category: 'Mission base', amount: 3500, percentages: { architect: 35, ida: 65 } },
];

describe('partsMissionsDeContact', () => {
  it('relit la part du contact sur chaque mission, 0 quand il en est absent', () => {
    expect(partsMissionsDeContact([...missions, { id: 'det', percentages: { architect: 100 } }], 'ida'))
      .toEqual({ esquisse: 40, aps: 50, apd: 65, det: 0 });
  });

  it('ne renvoie rien sans contact ni mission', () => {
    expect(partsMissionsDeContact(missions, undefined)).toBeUndefined();
    expect(partsMissionsDeContact([], 'ida')).toBeUndefined();
  });

  it('lit la part de l\'agence', () => {
    expect(partAgenceDeMission(missions[2])).toBe(35);
    expect(partAgenceDeMission({ id: 'x', percentages: {} })).toBeUndefined();
  });
});

describe('parts contractuelles d\'une mission', () => {
  const contrat = {
    missions_list: [
      { id: 'esquisse', part_agence: 60 }, { id: 'aps', part_agence: 50 }, { id: 'apd', part_agence: 35 }, { id: 'ajoutee' },
    ],
    cotraitants: [{ id: 'c1', fee_pct: 53.06, parts_missions: { esquisse: 40, aps: 50, apd: 65 } }],
  };

  it('donne à chaque mission sa propre répartition', () => {
    expect([partAgenceMission(contrat, 'esquisse'), partCotraitantMission(contrat.cotraitants[0], 'esquisse')]).toEqual([60, 40]);
    expect([partAgenceMission(contrat, 'aps'), partCotraitantMission(contrat.cotraitants[0], 'aps')]).toEqual([50, 50]);
    expect([partAgenceMission(contrat, 'apd'), partCotraitantMission(contrat.cotraitants[0], 'apd')]).toEqual([35, 65]);
  });

  it('se replie sur la part globale pour une mission sans détail, l\'agence au solde', () => {
    expect(partCotraitantMission(contrat.cotraitants[0], 'ajoutee')).toBe(53.06);
    expect(partAgenceMission(contrat, 'ajoutee')).toBeCloseTo(46.94);
  });

  it('garde l\'ancien comportement pour un contrat sans détail par mission', () => {
    const ancien = { missions_list: [{ id: 'aps' }], cotraitants: [{ fee_pct: 30 }, { fee_pct: 20 }] };
    expect(partCotraitantMission(ancien.cotraitants[0], 'aps')).toBe(30);
    expect(partAgenceMission(ancien, 'aps')).toBe(50);
  });
});

describe('contratFieldsFromProposal : répartition par mission', () => {
  it('conserve la part de chaque membre sur chaque mission', () => {
    const f = contratFieldsFromProposal({
      id: 'p1', title: 'Maison', amount: 9000, status: 'Accepted', description: '', created_at: '2026-12-01',
      fee_distribution: JSON.stringify({ missions }),
      specialties_list: [{ id: 's1', proposal_id: 'p1', specialty_name: 'Architecte d\'intérieur', contact_id: 'ida' }],
    } as Proposal);
    expect(f.cotraitants![0].parts_missions).toEqual({ esquisse: 40, aps: 50, apd: 65 });
    expect(f.missions_list!.map(m => m.part_agence)).toEqual([60, 50, 35]);
  });
});
