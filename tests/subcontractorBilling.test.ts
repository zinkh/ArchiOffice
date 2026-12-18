import { describe, expect, it } from 'vitest';
import { centsHT, subcontractorAllowance, subcontractorBilling } from '../src/lib/subcontractorBilling';

const members = [{ id: 'm', contact_id: 'a', contact_name: 'BET', montant: 1000 }];
const line = (montant_ht: number) => ({ contact_id: 'a', nom: 'Ancien nom', montant_ht });
const note = (id: string, value: number, contrat_id = 'c') =>
  ({ id, contrat_id, sous_traitants_facturation: [line(value)] });

describe('Suivi de la sous-traitance', () => {
  it('remplace la note en édition et ignore les autres contrats', () => {
    const { rows, byLine } = subcontractorBilling('c', members,
      [note('1', 700), note('2', 200), note('3', 250, 'autre')], '2', [line(300)]);
    expect(rows).toHaveLength(1);
    expect(byLine[0]).toMatchObject({ name: 'BET', prior: 70000, current: 30000, limit: 100000 });
  });

  it('conserve les dépassements historiques et les montants au centime', () => {
    const [row] = subcontractorBilling('c', members, [note('1', 900.10), note('2', 100.11)]).rows;
    expect(row.prior - row.limit!).toBe(21);
    expect(subcontractorAllowance(row, 0, 100000, 0).stCap).toBe(0);
  });

  it('déduit les autres missions et réintègre la cellule en cours', () => {
    const row = { prior: 70000, current: 20000, limit: 100000 };
    expect(subcontractorAllowance(row, 5000, 60000, 20000).stCap).toBe(15000);
    expect(subcontractorAllowance(row, 5000, 22000, 20000).stCap).toBe(7000);
    expect(centsHT(0.1 + 0.2)).toBe(30);
  });

  it('distingue un plafond nul et une ligne hors contrat', () => {
    const { rows } = subcontractorBilling('c', [{ ...members[0], montant: 0 }], [], undefined,
      [line(10), { nom: 'Archive', montant_ht: 12 }]);
    expect(rows.map(r => r.limit)).toEqual([0, null]);
  });
});
