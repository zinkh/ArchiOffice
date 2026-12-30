import { describe, expect, it } from 'vitest';
import { buildProfitability } from '../profitability';
import { missionsPartAgence } from '../repartitionContrat';

const missions_list = [
  { id: 'esquisse', name: 'ESQ', pct: 40, incluse: true }, { id: 'aps', name: 'APS', pct: 60, incluse: true },
  { id: 'opc', name: 'OPC', pct: 10, incluse: false },
];
const budgets = (contrat: any, honoraires = 1000) => {
  const { rows, total } = buildProfitability(honoraires, missionsPartAgence(contrat, honoraires), {});
  return [...rows.map(r => Math.round(r.budget * 100) / 100), Math.round(total.budget * 100) / 100];
};

describe('missionsPartAgence', () => {
  it('garde tous les honoraires quand l’agence est seule', () => {
    expect(budgets({ missions_list })).toEqual([400, 600, 1000]);
  });

  it('prend la part de l’agence propre à chaque mission, sinon la part globale du cotraitant', () => {
    expect(budgets({ missions_list, cotraitants: [{ fee_pct: 99, parts_missions: { esquisse: 40, aps: 50 } }] })).toEqual([240, 300, 540]);
    expect(budgets({ missions_list, cotraitants: [{ fee_pct: 50 }] })).toEqual([200, 300, 500]);
  });

  it('déduit la sous-traitance avant le partage, quel que soit le payeur', () => {
    const cotraitants = [{ id: 'ct', fee_pct: 50 }];
    for (const payeur of ['agence', 'moa', 'ct']) {
      expect(budgets({ missions_list, cotraitants, sous_traitants: [{ montant: 200, payeur }] })).toEqual([160, 240, 400]);
    }
    expect(budgets({ missions_list, sous_traitants: [{ montant: 200 }, { montant: null }] })).toEqual([320, 480, 800]);
  });

  it('retrouve la part nette d’un contrat à 50 % avec 24 400 € de sous-traitance', () => {
    const contrat = { missions_list, cotraitants: [{ fee_pct: 50 }], sous_traitants: [{ montant: 12600 }, { montant: 5800 }, { montant: 6000 }] };
    expect(budgets(contrat, 81607.35).at(-1)).toBeCloseTo((81607.35 - 24400) / 2, 1);
  });

  it('ne descend jamais sous zéro et supporte une affaire sans contrat', () => {
    expect(budgets({ missions_list, sous_traitants: [{ montant: 5000 }] })).toEqual([0, 0, 0]);
    expect(missionsPartAgence(null, 1000)).toEqual([]);
  });
});
