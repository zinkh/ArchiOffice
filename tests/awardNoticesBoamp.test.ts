import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import axios from 'axios';
import type { Express } from 'express';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';

const eforms = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'boamp-26-116815.json'), 'utf8'));
const legacy = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'boamp-21-55287.json'), 'utf8'));
const LINK = 'https://www.boamp.fr/pages/avis/?q=idweb:%2226-116815%22';

let app: Express;
beforeAll(async () => { app = await getTestApp(); });
afterEach(() => { vi.restoreAllMocks(); });

function enterpriseUser() {
  const tenantId = makeTenant({ plan: 'enterprise' });
  return { tenantId, ...makeUser(tenantId) };
}

/** Simule l'API du BOAMP : un avis par numéro, ou une liste pour l'historique. */
function mockBoamp(records: any[]) {
  return vi.spyOn(axios, 'get').mockImplementation(async (_url: string, config: any) => {
    const where: string = config?.params?.where || '';
    const byId = where.match(/^idweb="([^"]+)"$/);
    if (byId) return { data: { results: records.filter(r => r.idweb === byId[1]).slice(0, 1) } } as any;
    const offset = Number(config?.params?.offset) || 0;
    const limit = Number(config?.params?.limit) || 100;
    return { data: { total_count: records.length, results: records.slice(offset, offset + limit) } } as any;
  });
}

const copyOf = (record: any, idweb: string) => ({ ...record, idweb });

describe('import d\'un avis par lien BOAMP', () => {
  it('lit l\'avis à la source, l\'enregistre en public et relie le cabinet', async () => {
    mockBoamp([eforms]);
    const { token, tenantId } = enterpriseUser();

    const preview = await request(app).post('/api/award-notices/preview').set(authHeader(token)).send({ url: LINK });
    expect(preview.status).toBe(200);
    expect(preview.body.notice.idweb).toBe('26-116815');
    expect(preview.body.notice.groupMembers).toHaveLength(7);
    expect(preview.body.existing).toBeNull();

    const first = await request(app).post('/api/award-notices/import').set(authHeader(token)).send({ url: LINK });
    expect(first.status).toBe(201);
    expect(first.body.visibility).toBe('public');
    expect(first.body.notice.tenant_id).toBeNull();
    expect(first.body.notice.source).toBe('boamp');
    expect(first.body.notice.buyer_name).toBe('HUS-Etablissement support du GHT 10');
    expect(fakeSupabaseAdmin.getTable('tenant_award_notices').some((l: any) => l.tenant_id === tenantId && l.notice_id === first.body.notice.id)).toBe(true);

    const detail = await request(app).get(`/api/award-notices/${first.body.notice.id}`).set(authHeader(token));
    expect(detail.body.members).toHaveLength(7);
    expect(detail.body.winners[0].name).toBe('Groupement GRABLI Architecture');

    const again = await request(app).post('/api/award-notices/import').set(authHeader(token)).send({ idweb: '26-116815' });
    expect(again.status).toBe(200);
    expect(again.body.created).toBe(false);
    expect(fakeSupabaseAdmin.getTable('award_notices').filter((n: any) => n.idweb === '26-116815' && n.tenant_id === null)).toHaveLength(1);
  });

  it('un autre cabinet Enterprise voit l\'avis public sans le relire', async () => {
    const spy = mockBoamp([copyOf(eforms, '26-300001')]);
    const a = enterpriseUser();
    const created = await request(app).post('/api/award-notices/import').set(authHeader(a.token)).send({ idweb: '26-300001' });
    const b = enterpriseUser();
    const list = await request(app).get('/api/award-notices').set(authHeader(b.token));
    expect(list.body.some((n: any) => n.id === created.body.notice.id)).toBe(true);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('une version privée déposée avant la version publique ne compte pas deux fois', async () => {
    const { token } = enterpriseUser();
    const text = readFileSync(join(__dirname, 'fixtures', 'avis-26-116815.txt'), 'utf8').replaceAll('26-116815', '26-300002');
    const priv = await request(app).post('/api/award-notices/import').set(authHeader(token)).send({ text });
    expect(priv.body.visibility).toBe('private');
    mockBoamp([copyOf(eforms, '26-300002')]);
    await request(app).post('/api/award-notices/import').set(authHeader(token)).send({ idweb: '26-300002' });
    const list = await request(app).get('/api/award-notices').set(authHeader(token));
    expect(list.body.filter((n: any) => n.idweb === '26-300002')).toHaveLength(1);
    expect(list.body.find((n: any) => n.idweb === '26-300002').tenant_id).toBeNull();
  });

  it('refuse une adresse qui n\'est pas celle du BOAMP, sans appeler le réseau', async () => {
    const spy = mockBoamp([eforms]);
    const { token } = enterpriseUser();
    const res = await request(app).post('/api/award-notices/preview').set(authHeader(token)).send({ url: 'https://exemple.fr/?q=idweb:26-116815' });
    expect(res.status).toBe(400);
    expect(spy).not.toHaveBeenCalled();
  });

  it('refuse une annonce qui n\'est pas un avis de résultats', async () => {
    mockBoamp([{ ...copyOf(eforms, '26-300003'), nature: 'APPEL_OFFRE' }]);
    const { token } = enterpriseUser();
    const res = await request(app).post('/api/award-notices/import').set(authHeader(token)).send({ idweb: '26-300003' });
    expect(res.status).toBe(400);
    expect(fakeSupabaseAdmin.getTable('award_notices').some((n: any) => n.idweb === '26-300003')).toBe(false);
  });

  it('répond 404 quand le BOAMP ne connaît pas le numéro, 502 quand il est injoignable', async () => {
    mockBoamp([]);
    const { token } = enterpriseUser();
    const missing = await request(app).post('/api/award-notices/import').set(authHeader(token)).send({ idweb: '26-999999' });
    expect(missing.status).toBe(404);
    vi.restoreAllMocks();
    vi.spyOn(axios, 'get').mockRejectedValue(Object.assign(new Error('down'), { response: { status: 500 } }));
    const down = await request(app).post('/api/award-notices/import').set(authHeader(token)).send({ idweb: '26-999999' });
    expect(down.status).toBe(502);
  });

  it('reste réservé au plan Enterprise', async () => {
    const spy = mockBoamp([eforms]);
    const tenantId = makeTenant({ plan: 'pro' });
    const { token } = makeUser(tenantId);
    const res = await request(app).post('/api/award-notices/import').set(authHeader(token)).send({ url: LINK });
    expect(res.status).toBe(403);
    expect(spy).not.toHaveBeenCalled();
  });
});

describe('reprise de l\'historique', () => {
  const body = { from: '2025-01-01', to: '2025-12-31' };

  it('annonce le nombre d\'avis sans rien écrire (aperçu)', async () => {
    mockBoamp([copyOf(eforms, '25-400001'), copyOf(legacy, '25-400002')]);
    const { token } = enterpriseUser();
    const before = fakeSupabaseAdmin.getTable('award_notices').length;
    const res = await request(app).post('/api/award-notices/history').set(authHeader(token)).send({ ...body, dry_run: true });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ total: 2, dry_run: true, created: 0 });
    expect(fakeSupabaseAdmin.getTable('award_notices').length).toBe(before);
  });

  it('enregistre les avis en public, page par page, et reste rejouable', async () => {
    const records = [copyOf(eforms, '25-400011'), copyOf(legacy, '25-400012'), { ...copyOf(eforms, '25-400013'), nature: 'APPEL_OFFRE' }];
    mockBoamp(records);
    const { token } = enterpriseUser();
    const first = await request(app).post('/api/award-notices/history').set(authHeader(token)).send({ ...body, department: '54' });
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ total: 3, created: 2, existing: 0, done: true, next_offset: null });
    expect(first.body.skipped).toEqual([{ idweb: '25-400013', reason: expect.stringMatching(/résultats/) }]);
    const saved = fakeSupabaseAdmin.getTable('award_notices').filter((n: any) => ['25-400011', '25-400012'].includes(n.idweb));
    expect(saved).toHaveLength(2);
    expect(saved.every((n: any) => n.tenant_id === null && n.source === 'boamp')).toBe(true);
    expect(fakeSupabaseAdmin.getTable('award_winners').filter((w: any) => saved.some((n: any) => n.id === w.notice_id)).length).toBeGreaterThanOrEqual(2);

    const replay = await request(app).post('/api/award-notices/history').set(authHeader(token)).send({ ...body, department: '54' });
    expect(replay.body).toMatchObject({ created: 0, existing: 2 });
    expect(fakeSupabaseAdmin.getTable('award_notices').filter((n: any) => n.idweb === '25-400011')).toHaveLength(1);
  });

  it('indique où reprendre quand il reste des avis', async () => {
    const records = Array.from({ length: 130 }, (_, i) => copyOf(legacy, `25-5${String(i).padStart(5, '0')}`));
    mockBoamp(records);
    const { token } = enterpriseUser();
    const first = await request(app).post('/api/award-notices/history').set(authHeader(token)).send(body);
    expect(first.body).toMatchObject({ total: 130, created: 100, done: false, next_offset: 100 });
    const second = await request(app).post('/api/award-notices/history').set(authHeader(token)).send({ ...body, offset: 100 });
    expect(second.body).toMatchObject({ created: 30, done: true, next_offset: null });
  });

  it.each([
    [{ from: 'hier', to: '2025-12-31' }, /invalide/],
    [{ from: '2025-06-01', to: '2025-01-01' }, /postérieure/],
    [{ from: '2014-01-01', to: '2014-06-01' }, /à partir du/],
    [{ from: '2023-01-01', to: '2025-12-31' }, /année/],
    [{ from: '2025-01-01', to: '2025-12-31', department: "54' OR 1=1" }, /Département/],
  ])('refuse une demande incorrecte %#', async (payload, message) => {
    const spy = mockBoamp([eforms]);
    const { token } = enterpriseUser();
    const res = await request(app).post('/api/award-notices/history').set(authHeader(token)).send(payload);
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(message);
    expect(spy).not.toHaveBeenCalled();
  });

  it('refuse une date de fin dans le futur', async () => {
    const spy = mockBoamp([eforms]);
    const { token } = enterpriseUser();
    const res = await request(app).post('/api/award-notices/history').set(authHeader(token)).send({ from: '2099-01-01', to: '2099-06-01' });
    expect(res.status).toBe(400);
    expect(spy).not.toHaveBeenCalled();
  });

  it.each(['trial', 'starter', 'pro', 'expired'])('refuse le plan %s', async plan => {
    const spy = mockBoamp([eforms]);
    const tenantId = makeTenant({ plan });
    const { token } = makeUser(tenantId);
    const res = await request(app).post('/api/award-notices/history').set(authHeader(token)).send(body);
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('ENTERPRISE_ONLY');
    expect(spy).not.toHaveBeenCalled();
  });
});

it('compte et importe les départements en une requête groupée sans doublons', async () => {
  const { token } = enterpriseUser();
  const get = mockBoamp([]);
  for (const dry_run of [true, false]) {
    await request(app).post('/api/award-notices/history').set(authHeader(token))
      .send({ from: '2025-01-01', to: '2025-12-31', department: '54, 2a; 971 54', dry_run }).expect(200);
  }
  expect(get).toHaveBeenCalledTimes(2);
  for (const [, config] of get.mock.calls) {
    expect((config?.params as { where: string }).where).toContain('AND (code_departement="54" OR code_departement="2A" OR code_departement="971")');
  }
});
