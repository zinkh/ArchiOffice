import { expect, test } from 'vitest';
import { balance, cost, validCosts, type Costs } from '../shared/bidCosts';

const data: Costs = { hours: 2, rate: 45, expenses: 10, fees: 1000, reason: 'price' };
const won = { status: 'Won', bid_costs: data };

test('only decided bids contribute and only won fees count', () => {
  const b = balance([won, ...['Lost', 'Draft', 'Submitted'].map(status => ({ ...won, status }))]);
  expect(b).toMatchObject({ total: 2, known: 2, spend: 20000, fees: 100000, ratio: 0.2 });
  expect([...b.losses]).toEqual([['price', 1]]);
});

test('missing data never produces an understated ratio', () => {
  expect(balance([won, { status: 'Lost' }]).ratio).toBeNull();
  for (const fees of [0, null]) expect(balance([{ status: 'Won', bid_costs: { ...data, fees } }]).ratio).toBeNull();
  expect(cost({ ...data, expenses: null })).toBeNull();
  expect(cost({ ...data, hours: 1.5, rate: 0.03, expenses: 0 })).toBe(5);
});

test('validates numeric precision, limits, enum and shape', () => {
  expect(validCosts(data)).toBe(true);
  expect(validCosts({ ...data, reason: null, hours: null })).toBe(true);
  for (const patch of [{ hours: -1 }, { rate: Infinity }, { expenses: 0.001 }, { fees: '2' },
    { reason: 'invalid' }, { tenant_id: 1 }, { hours: 100001 }]) expect(validCosts({ ...data, ...patch })).toBe(false);
  expect(validCosts({})).toBe(false);
});
