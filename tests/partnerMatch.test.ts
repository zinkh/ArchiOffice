import { expect, it } from 'vitest';
import { checkExclusivity, historyFor, recommend, specialtyKey } from '../shared/partnerMatch';

it('distingue les lots et le silence du partenaire', () => {
  expect(checkExclusivity('totale','other_lot')).toBe('conflict');
  expect(checkExclusivity('partielle','other_lot')).toBe('distinct');
  expect(checkExclusivity('partielle','same_lot')).toBe('conflict');
  expect(checkExclusivity('partielle','unspecified_lot')).toBe('check_lot');
  expect(checkExclusivity('totale','unknown')).toBe('check_partner');
  expect(checkExclusivity('indeterminee','same_lot')).toBe('check_rule');
  expect(checkExclusivity('aucune','same_lot')).toBe('unrestricted');
  expect(checkExclusivity('totale','free')).toBe('clear');
});

it('déduplique les dossiers, respecte le classement manuel et exclut le dossier courant', () => {
  const target = { id: 'me', client: 'État', title: 'École', status: 'Won' };
  const tender = { ...target, id: 'old', client: 'ETAT', project_category: 'sports' };
  const assignment = { tender_id: 'old', contact_id: 'a', specialty_name: 'BET Structures' };
  const result = historyFor(target, [target, tender, { ...target, id: 'draft', status: 'Draft' }], [
    assignment, assignment, { ...assignment, tender_id: 'me' }, { ...assignment, tender_id: 'draft' },
  ]);
  expect(result).toEqual([{ contact: 'a', specialty: 'structure', total: 1, buyer: 1, similar: 0, won: 1 }]);
  expect(specialtyKey('Bureau d’études Fluides')).toBe('fluides');
});

it('privilégie le client et écarte les contacts inactifs, déjà affectés ou sollicités', () => {
  const base = { first_name: 'BET', last_name: 'A', specialite: ['Structure'] };
  const contacts = ['a','b','c','d','e'].map(id => ({ ...base, id, relation_status: id === 'd' ? 'inactif' : null }));
  const record = { specialty: 'structure', total: 2, won: 2, buyer: 0, similar: 2 };
  const history = [{ ...record, contact: 'a' }, { ...record, contact: 'b', buyer: 1, won: 0 }];
  const ranked = recommend('BET Structure', contacts, history, [{ contact_id: 'c', specialty_name: 'Structures' }]);
  expect(ranked.map(c => c.id)).toEqual(['b','a','e']);
  expect(recommend('Acoustique', contacts, history, [])).toEqual([]);
});

it('reconnaît la spécialité sans confondre deux lots', () => {
  const contacts = [{ id: 'a', first_name: 'BET', last_name: 'A', specialite: ['Structure'] }];
  const assigned = [{ contact_id: 'a', specialty_name: 'Lot n° 1 – Structure' }];
  expect(recommend('Lot n° 2 – BET Structure', contacts, [], assigned)).toHaveLength(1);
  expect(recommend('Lot n° 1 – Structure', contacts, [], assigned)).toHaveLength(0);
});
