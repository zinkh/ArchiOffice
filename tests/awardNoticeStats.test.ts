import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getTestApp, makeTenant, makeUser, authHeader } from './testServer';
import { computeAwardStats } from '../server/awardNoticeStats';

const noticeText = readFileSync(join(__dirname, 'fixtures', 'avis-26-116815.txt'), 'utf8');
const withId = (idweb: string) => noticeText.replaceAll('26-116815', idweb);

describe('computeAwardStats', () => {
  const notices = [
    { id: 'n1', notice_date: '2025-03-10', buyer_name: 'Ville A', buyer_normalized: 'ville a', department: '67', place_city: 'Strasbourg', offers_received: 4, sme_offers: 3, criteria: [{ label: 'Valeur technique', weight: 65 }] },
    { id: 'n2', notice_date: '2026-01-20', buyer_name: 'Ville A', buyer_normalized: 'ville a', department: '67', place_city: 'Strasbourg', offers_received: 6, sme_offers: 2, criteria: [{ label: 'Valeur technique de l\'offre', weight: 60 }] },
    { id: 'n3', notice_date: '2026-02-02', buyer_name: 'Ville B', buyer_normalized: 'ville b', department: '54', place_city: 'Nancy', offers_received: 3, sme_offers: 3, criteria: [{ label: 'Technique', weight: 70 }] },
  ];
  const winners = [
    { notice_id: 'n1', name: 'Cabinet W1', name_normalized: 'cabinet w1' },
    { notice_id: 'n2', name: 'Cabinet W1 SAS', name_normalized: 'cabinet w1' },
    { notice_id: 'n3', name: 'Cabinet W2', name_normalized: 'cabinet w2' },
  ];
  const members = [
    { notice_id: 'n1', name: 'BET X', name_normalized: 'bet x', role: 'bet' },
    { notice_id: 'n1', name: 'Acou Y', name_normalized: 'acou y', role: 'acoustique' },
    { notice_id: 'n2', name: 'BET X', name_normalized: 'bet x', role: 'bet' },
    { notice_id: 'n2', name: 'BET X', name_normalized: 'bet x', role: 'bet' },
    { notice_id: 'n3', name: 'BET Z', name_normalized: 'bet z', role: 'bet' },
  ];
  const stats = computeAwardStats({ notices, winners, members });

  it('compte par année, acheteur, lauréat, département et ville', () => {
    expect(stats.byYear).toEqual([{ key: '2025', label: '2025', count: 1 }, { key: '2026', label: '2026', count: 2 }]);
    expect(stats.topBuyers[0]).toMatchObject({ label: 'Ville A', count: 2 });
    expect(stats.topWinners[0]).toMatchObject({ key: 'cabinet w1', count: 2 });
    expect(stats.byDepartment[0]).toMatchObject({ key: '67', count: 2 });
    expect(stats.byCity[0]).toMatchObject({ label: 'Strasbourg', count: 2 });
  });

  it('compte un bureau d\'études une fois par avis, par rôle', () => {
    expect(stats.betByRole.bet.map(r => [r.label, r.count])).toEqual([['BET X', 2], ['BET Z', 1]]);
    expect(stats.betByRole.acoustique).toEqual([{ key: 'acou y', label: 'Acou Y', count: 1 }]);
    expect(stats.betByRole.economie).toEqual([]);
  });

  it('relie acheteurs et lauréats', () => {
    expect(stats.links[0]).toMatchObject({ buyer: 'Ville A', count: 2 });
    expect(stats.links).toHaveLength(2);
  });

  it('calcule les moyennes et la couverture', () => {
    expect(stats.totals).toMatchObject({ notices: 3, withGroup: 3, averageOffers: 4.3, smeShare: 61.5, averageTechnicalWeight: 65 });
    expect(stats.coverage).toBe(100);
  });

  it('ignore les lauréats et membres d\'avis hors périmètre, et rend des valeurs vides sans avis', () => {
    const scoped = computeAwardStats({ notices: [notices[0]], winners, members });
    expect(scoped.topWinners).toEqual([{ key: 'cabinet w1', label: 'Cabinet W1', count: 1 }]);
    const empty = computeAwardStats({ notices: [], winners: [], members: [] });
    expect(empty.totals.notices).toBe(0);
    expect(empty.coverage).toBeNull();
    expect(empty.totals.averageOffers).toBeNull();
  });

  it('signale une couverture partielle quand le groupement est illisible', () => {
    const partial = computeAwardStats({ notices, winners, members: members.filter(m => m.notice_id === 'n1') });
    expect(partial.coverage).toBe(33.3);
  });
});

describe('GET /api/award-notices/stats', () => {
  let app: Express;
  beforeAll(async () => { app = await getTestApp(); });

  it('est réservée au plan Enterprise', async () => {
    const { token } = makeUser(makeTenant({ plan: 'pro' }));
    const res = await request(app).get('/api/award-notices/stats').set(authHeader(token));
    expect(res.status).toBe(403);
  });

  it('agrège les avis importés par le cabinet, sans toucher à ceux des autres', async () => {
    const tenantA = makeTenant({ plan: 'enterprise' });
    const a = makeUser(tenantA);
    const b = makeUser(makeTenant({ plan: 'enterprise' }));
    for (const id of ['26-910001', '26-910002', '26-910003']) {
      const res = await request(app).post('/api/award-notices/import').set(authHeader(a.token)).send({ text: withId(id) });
      expect(res.status).toBe(201);
    }
    const stats = await request(app).get('/api/award-notices/stats').set(authHeader(a.token));
    expect(stats.status).toBe(200);
    expect(stats.body.totals.notices).toBe(3);
    expect(stats.body.byYear).toEqual([{ key: '2026', label: '2026', count: 3 }]);
    expect(stats.body.byDepartment[0]).toMatchObject({ key: '67', count: 3 });
    expect(stats.body.topWinners[0]).toMatchObject({ key: 'grabli architecture', count: 3 });
    expect(stats.body.betByRole.bet.map((r: any) => r.count)).toEqual([3, 3, 3]);
    expect(stats.body.betByRole.acoustique[0]).toMatchObject({ label: 'Acoustb', count: 3 });
    expect(stats.body.links[0]).toMatchObject({ buyer: 'HUS-Etablissement support du GHT 10', count: 3 });
    expect(stats.body.totals.averageTechnicalWeight).toBe(65);

    const other = await request(app).get('/api/award-notices/stats').set(authHeader(b.token));
    expect(other.body.totals.notices).toBe(0);
  });

  it('filtre par département et par période', async () => {
    const { token } = makeUser(makeTenant({ plan: 'enterprise' }));
    await request(app).post('/api/award-notices/import').set(authHeader(token)).send({ text: withId('26-920001') });
    const wrongDept = await request(app).get('/api/award-notices/stats?department=54').set(authHeader(token));
    expect(wrongDept.body.totals.notices).toBe(0);
    const inRange = await request(app).get('/api/award-notices/stats?from=2026-01-01&to=2026-12-31').set(authHeader(token));
    expect(inRange.body.totals.notices).toBe(1);
    const outOfRange = await request(app).get('/api/award-notices/stats?from=2027-01-01').set(authHeader(token));
    expect(outOfRange.body.totals.notices).toBe(0);
  });
});
