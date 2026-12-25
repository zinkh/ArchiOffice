// Références d'inspiration publiques ou privées : server/routes/inspirationPublic.ts.
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';

let app: Express;
beforeAll(async () => { app = await getTestApp(); });

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('y'.repeat(300))]);
const LINK = 'https://exemple.fr/claustra';
const table = () => fakeSupabaseAdmin.getTable('inspiration_items') as any[];
const cabinet = () => { const tenantId = makeTenant(); return { tenantId, ...makeUser(tenantId) }; };
let seq = 0;
function seedProject(tenantId: string) {
  const id = `pub-proj-${(seq += 1)}`;
  fakeSupabaseAdmin.seed('projects', [{ id, tenant_id: tenantId, project_code: '26014', name: 'Affaire confidentielle' }]);
  return id;
}

let owner: ReturnType<typeof cabinet>;
let reader: ReturnType<typeof cabinet>;
beforeEach(() => { owner = cabinet(); reader = cabinet(); });

const add = async (visibility?: string) => {
  const req = request(app).post('/api/inspiration-items').set(authHeader(owner.token))
    .field('project_id', seedProject(owner.tenantId)).field('title', 'Claustra').field('source_url', LINK);
  if (visibility) req.field('visibility', visibility);
  const res = await req.attach('file', JPEG, { filename: 'facade.jpg', contentType: 'image/jpeg' });
  expect(res.status).toBe(201);
  return res.body.item;
};
const put = (token: string, id: string, body: object) =>
  request(app).put(`/api/inspiration-items/${id}`).set(authHeader(token)).send(body);
const list = async (token: string) => (await request(app).get('/api/inspiration-public').set(authHeader(token)).expect(200)).body;
const seen = async (token: string, id: string) => (await list(token)).items.find((i: any) => i.id === id);

describe('Références publiques', () => {
  it('restent privées par défaut, puis se partagent et se retirent', async () => {
    const item = await add();
    const file = () => request(app).get(`/api/inspiration-public/${item.id}/file`).set(authHeader(reader.token));
    expect(await seen(reader.token, item.id)).toBeUndefined();
    expect((await file()).status).toBe(404);

    expect((await put(owner.token, item.id, { visibility: 'public' })).status).toBe(200);
    expect(await seen(reader.token, item.id)).toMatchObject({ title: 'Claustra', source_url: LINK, shared: true });
    expect((await file()).body.url).toBeTruthy();
    expect(await seen(owner.token, item.id)).toBeUndefined();

    await put(owner.token, item.id, { visibility: 'private' }).expect(200);
    expect(await seen(reader.token, item.id)).toBeUndefined();
    expect((await file()).status).toBe(404);
  });

  it('ne révèlent ni cabinet, ni affaire, ni auteur, ni chemin de fichier', async () => {
    const item = await add('public');
    const view = await seen(reader.token, item.id);
    expect(Object.keys(view).sort()).toEqual([
      'caption', 'category', 'created_at', 'file_url', 'id', 'origin_item_id', 'phase', 'project_id', 'shared', 'source_url', 'tags', 'title', 'visibility',
    ]);
    expect(view.project_id).toBeNull();
    expect(JSON.stringify(view)).not.toContain(owner.tenantId);
    expect(JSON.stringify(view)).not.toContain(owner.userId);
  });

  it('ne se modifient ni ne se suppriment depuis un autre cabinet', async () => {
    const item = await add('public');
    expect((await put(reader.token, item.id, { visibility: 'private', title: 'x' })).status).toBe(404);
    expect((await request(app).delete(`/api/inspiration-items/${item.id}`).set(authHeader(reader.token))).status).toBe(404);
    expect(table().find(i => i.id === item.id)).toMatchObject({ visibility: 'public', title: 'Claustra' });
  });

  it('se reprennent dans une affaire : copie privée, avec son propre fichier et son lien', async () => {
    const project = seedProject(reader.tenantId);
    const copy = (id: string) => request(app).post(`/api/inspiration-items/${id}/copy`).set(authHeader(reader.token)).send({ project_id: project });
    expect((await copy((await add()).id)).status).toBe(404);

    const item = await add('public');
    const res = await copy(item.id);
    expect(res.status).toBe(201);
    expect(res.body.item).toMatchObject({ tenant_id: reader.tenantId, project_id: project, source_url: LINK, origin_item_id: item.id });
    expect(res.body.item.visibility).not.toBe('public');
    expect(res.body.item.file_url).toContain(`/${reader.tenantId}/`);
  });

  it('se masquent selon le choix de chaque personne', async () => {
    const item = await add('public');
    const colleague = makeUser(reader.tenantId);
    const choose = (enabled: unknown) => request(app).put('/api/inspiration-public').set(authHeader(reader.token)).send({ enabled });
    expect((await choose('oui')).status).toBe(400);
    expect((await choose(false)).body).toEqual({ enabled: false, items: [], truncated: false });
    expect((await list(reader.token)).enabled).toBe(false);
    expect(await seen(colleague.token, item.id)).toBeTruthy();
    expect((await choose(true)).body.items.some((i: any) => i.id === item.id)).toBe(true);
  });

  it('exigent une session', async () => {
    expect((await request(app).get('/api/inspiration-public')).status).toBe(401);
  });
});

describe('Lien et visibilité d’une référence', () => {
  it('refuse une visibilité inconnue et un lien qui n’est pas http(s)', async () => {
    const item = await add();
    expect((await put(owner.token, item.id, { visibility: 'tous' })).status).toBe(400);
    expect((await put(owner.token, item.id, { source_url: 'javascript:alert(1)' })).status).toBe(400);
    expect((await put(owner.token, item.id, { source_url: 'https://exemple.fr/autre' })).body.source_url).toBe('https://exemple.fr/autre');
    expect((await put(owner.token, item.id, { source_url: null })).body.source_url).toBeNull();
  });

  it('garde le lien d’une référence sans image', async () => {
    const link = await request(app).post('/api/inspiration-items').set(authHeader(owner.token)).send({ general: true, source_url: LINK });
    expect((await put(owner.token, link.body.item.id, { source_url: '' })).status).toBe(400);
  });
});
