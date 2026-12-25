// Tags des références d'inspiration : saisie depuis l'extension navigateur, modification, liste du cabinet, copie.
import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';

let app: Express;
beforeAll(async () => { app = await getTestApp(); });

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('z'.repeat(300))]);
const cabinet = () => { const tenantId = makeTenant(); return { tenantId, ...makeUser(tenantId) }; };
const add = async (token: string, tags: string) => {
  const res = await request(app).post('/api/inspiration-items').set(authHeader(token))
    .field('general', '1').field('title', 'Claustra').field('source_url', 'https://exemple.fr/page').field('tags', tags)
    .attach('file', JPEG, { filename: 'claustra.jpg', contentType: 'image/jpeg' });
  expect(res.status).toBe(201);
  return res.body.item;
};
const tagsOf = async (token: string) => (await request(app).get('/api/inspiration-tags').set(authHeader(token)).expect(200)).body;

describe('Tags des références', () => {
  it('sont nettoyés à l’ajout, puis remplacés ou vidés', async () => {
    const { token } = cabinet();
    const item = await add(token, JSON.stringify(['Façade', 'facade', ' #bois  brûlé ', '', 3]));
    expect(item.tags).toEqual(['Façade', 'bois brûlé']);
    expect(item.source_url).toBe('https://exemple.fr/page');
    const put = (tags: unknown) => request(app).put(`/api/inspiration-items/${item.id}`).set(authHeader(token)).send({ tags });
    expect((await put(['Claustra'])).body.tags).toEqual(['Claustra']);
    expect((await put([])).body.tags).toEqual([]);
  });

  it('sont listés par cabinet, les plus utilisés d’abord', async () => {
    const mine = cabinet();
    const other = cabinet();
    await add(mine.token, 'bois, façade');
    await add(mine.token, 'Facade');
    await add(other.token, 'secret');
    expect(await tagsOf(mine.token)).toEqual({ enabled: true, tags: [{ tag: 'façade', count: 2 }, { tag: 'bois', count: 1 }] });
  });

  it('suivent la référence reprise dans une affaire', async () => {
    const { token, tenantId } = cabinet();
    fakeSupabaseAdmin.seed('projects', [{ id: `tags-${tenantId}`, tenant_id: tenantId, project_code: '26014', name: 'École' }]);
    const item = await add(token, 'bois');
    const res = await request(app).post(`/api/inspiration-items/${item.id}/copy`).set(authHeader(token)).send({ project_id: `tags-${tenantId}` });
    expect(res.status).toBe(201);
    expect(res.body.item.tags).toEqual(['bois']);
  });
});
