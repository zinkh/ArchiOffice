import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getTestApp, makeTenant, makeUser, authHeader, fakeSupabaseAdmin } from './testServer';

const noticeText = readFileSync(join(__dirname, 'fixtures', 'avis-26-116815.txt'), 'utf8');
const withId = (idweb: string) => noticeText.replaceAll('26-116815', idweb);

describe('GET /api/award-notices/group-proposal', () => {
  let app: Express;
  beforeAll(async () => { app = await getTestApp(); });

  it('est réservée au plan Enterprise', async () => {
    const { token } = makeUser(makeTenant({ plan: 'starter' }));
    const res = await request(app).get('/api/award-notices/group-proposal').set(authHeader(token));
    expect(res.status).toBe(403);
  });

  it("propose les bureaux d'études de l'historique et les rattache aux contacts du cabinet", async () => {
    const tenantId = makeTenant({ plan: 'enterprise' });
    const user = makeUser(tenantId);
    for (const id of ['26-920001', '26-920002']) {
      const res = await request(app).post('/api/award-notices/import').set(authHeader(user.token)).send({ text: withId(id) });
      expect(res.status).toBe(201);
    }
    fakeSupabaseAdmin.seed('contacts', [
      { id: 'ct-acou', tenant_id: tenantId, company_name: 'ACOUSTB', first_name: 'Eva', last_name: 'Lin' },
      { id: 'ct-foreign', tenant_id: 'autre-cabinet', company_name: 'ACOUSTB', first_name: 'X', last_name: 'Y' },
    ]);
    const res = await request(app).get('/api/award-notices/group-proposal?department=67').set(authHeader(user.token));
    expect(res.status).toBe(200);
    expect(res.body.basis.noticesWithGroup).toBe(2);
    const acoustique = res.body.roles.find((r: any) => r.role === 'acoustique');
    expect(acoustique.suggested).toBe(true);
    expect(acoustique.candidates[0]).toMatchObject({ total: 2, inDepartment: 2, contact: { id: 'ct-acou', name: 'Eva Lin' } });
  });

  it("ne lit pas l'historique d'un autre cabinet", async () => {
    const a = makeUser(makeTenant({ plan: 'enterprise' }));
    const b = makeUser(makeTenant({ plan: 'enterprise' }));
    await request(app).post('/api/award-notices/import').set(authHeader(a.token)).send({ text: withId('26-920010') });
    const res = await request(app).get('/api/award-notices/group-proposal').set(authHeader(b.token));
    expect(res.status).toBe(200);
    expect(res.body.basis.noticesWithGroup).toBe(0);
  });
});
