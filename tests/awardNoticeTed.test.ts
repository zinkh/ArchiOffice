import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import axios from 'axios';
import type { Express } from 'express';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildTedHistoryQuery, fetchTedHistoryPage, fetchTedNotice, loadTedNotice, parseTedReference, tedNoticeToNotice } from '../server/awardNoticeTed';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';

const fixtures = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'ted-notices.json'), 'utf8'));
const contest = fixtures.de_contest;
const criteria = fixtures.de_criteria;
const french = fixtures.fr;

describe('parseTedReference', () => {
  it.each([
    ['https://ted.europa.eu/fr/notice/-/detail/6631-2025', '6631-2025'],
    ['https://ted.europa.eu/en/notice/6631-2025/html', '6631-2025'],
    ['6631-2025', '6631-2025'],
    ['  32955-2025 ', '32955-2025'],
  ])('lit %s', (input, expected) => expect(parseTedReference(input)).toBe(expected));

  it.each(['https://exemple.fr/notice/6631-2025', 'https://ted.europa.eu.evil.com/6631-2025', '26-116815', 'rien', ''])('refuse %s', input => {
    expect(parseTedReference(input)).toBeNull();
  });
});

describe('avis TED', () => {
  it('lit un concours : acheteur, lauréats, offres, sans code postal étranger', () => {
    const n: any = tedNoticeToNotice(contest);
    expect(n.idweb).toBe('6631-2025');
    expect(n.buyer.name).toBe('Landkreis Unterallgäu');
    expect(n.buyer.postalCode ?? null).toBeNull();
    expect(n.winners).toHaveLength(5);
    expect(n.winners.every((w: any) => (w.postalCode ?? null) === null)).toBe(true);
    expect(n.offersReceived).toBe(21);
    expect(n.groupMembers ?? []).toEqual([]);
    expect(n.warnings.join(' ')).toMatch(/5/);
  });

  it('lit les critères avec leur pondération', () => {
    const n: any = tedNoticeToNotice(criteria);
    expect(n.offersReceived).toBe(22);
    expect(n.criteria.map((c: any) => c.weight)).toEqual([50, 20, 15, 15]);
  });

  it('refuse un avis français (déjà au BOAMP) et un avis vide', () => {
    expect(() => tedNoticeToNotice(french)).toThrow(/BOAMP/);
    expect(() => tedNoticeToNotice({ ...contest, 'notice-type': 'cn-standard' })).toThrow();
  });
});

describe('appels à l\'API TED', () => {
  it('interroge par numéro de publication et refuse une référence invalide', async () => {
    const calls: any[] = [];
    const post = async (_u: string, body: any) => { calls.push(body); return { notices: [contest] } as any; };
    const n: any = await loadTedNotice('https://ted.europa.eu/fr/notice/-/detail/6631-2025', post as any);
    expect(n.idweb).toBe('6631-2025');
    expect(calls[0].query).toContain('6631-2025');
    await expect(fetchTedNotice('1-2025" OR 1=1', post as any)).rejects.toThrow();
  });

  it('construit la requête d\'historique et refuse la France', async () => {
    const q = buildTedHistoryQuery({ from: '2025-01-01', to: '2025-12-31', country: 'DEU' } as any);
    expect(q).toContain('buyer-country=DEU');
    expect(q).toContain('publication-date>=20250101');
    expect(q).toContain('publication-date<=20251231');
    const post = async () => ({ notices: [], totalNoticeCount: 0 }) as any;
    await expect(fetchTedHistoryPage({ from: '2025-01-01', to: '2025-12-31', country: 'FRA' } as any, post)).rejects.toThrow(/BOAMP/);
    await expect(fetchTedHistoryPage({ from: '2025-01-01', to: '2025-12-31', country: 'de' } as any, post)).rejects.toThrow();
  });

  it('numérote les pages d\'après le décalage', async () => {
    let body: any;
    const post = async (_u: string, b: any) => { body = b; return { notices: [contest], totalNoticeCount: 250 } as any; };
    const page: any = await fetchTedHistoryPage({ from: '2025-01-01', to: '2025-12-31', country: 'DEU', offset: 200 } as any, post);
    expect(body.page).toBe(3);
    expect(page.total).toBe(250);
  });
});

describe('routes : avis TED', () => {
  let app: Express;
  beforeAll(async () => { app = await getTestApp(); });
  afterEach(() => { vi.restoreAllMocks(); });
  const enterprise = () => { const tenantId = makeTenant({ plan: 'enterprise' }); return { tenantId, ...makeUser(tenantId) }; };
  const mockTed = (notices: any[]) => vi.spyOn(axios, 'post').mockImplementation((async (_u: string, body: any) => {
    const q: string = body?.query || '';
    const byNumber = q.match(/publication-number="([^"]+)"/);
    if (byNumber) return { data: { notices: notices.filter(n => n['publication-number'] === byNumber[1]).slice(0, 1) } };
    const limit = Number(body.limit) || 100;
    const start = (Number(body.page || 1) - 1) * limit;
    return { data: { notices: notices.slice(start, start + limit), totalNoticeCount: notices.length } };
  }) as any);

  it('lit un avis par lien TED et le range en public, source ted', async () => {
    mockTed([contest]);
    const { token } = enterprise() as any;
    const link = 'https://ted.europa.eu/fr/notice/-/detail/6631-2025';
    const preview = await request(app).post('/api/award-notices/preview').set(authHeader(token)).send({ url: link });
    expect(preview.status).toBe(200);
    const saved = await request(app).post('/api/award-notices/import').set(authHeader(token)).send({ url: link });
    expect([200, 201]).toContain(saved.status);
    const rows = fakeSupabaseAdmin.getTable('award_notices').filter((n: any) => n.idweb === '6631-2025');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ tenant_id: null, source: 'ted' });
  });

  it('refuse un avis français au nom de TED', async () => {
    mockTed([french]);
    const { token } = enterprise() as any;
    const res = await request(app).post('/api/award-notices/import').set(authHeader(token)).send({ url: '10039-2026' });
    expect(res.status).toBe(400);
  });

  it('reprend l\'historique TED d\'un pays, exige le pays, refuse la France', async () => {
    mockTed([{ ...contest, 'publication-number': '7001-2025' }, { ...criteria, 'publication-number': '7002-2025' }]);
    const { token } = enterprise() as any;
    const body = { source: 'ted', country: 'DEU', from: '2025-01-01', to: '2025-12-31' };
    const count = await request(app).post('/api/award-notices/history').set(authHeader(token)).send({ ...body, dry_run: true });
    expect(count.status).toBe(200);
    expect(count.body.total).toBe(2);
    const run = await request(app).post('/api/award-notices/history').set(authHeader(token)).send(body);
    expect(run.status).toBe(200);
    expect(run.body).toMatchObject({ created: 2, done: true });
    const replay = await request(app).post('/api/award-notices/history').set(authHeader(token)).send(body);
    expect(replay.body).toMatchObject({ created: 0, existing: 2 });
    expect((await request(app).post('/api/award-notices/history').set(authHeader(token)).send({ ...body, country: undefined })).status).toBe(400);
    expect((await request(app).post('/api/award-notices/history').set(authHeader(token)).send({ ...body, country: 'FRA' })).status).toBe(400);
  });
});
