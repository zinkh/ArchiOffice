// Catalogue d'inspirations du cabinet : server/routes/inspirationCatalogue.ts et l'ajout sans affaire.
import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';

let app: Express;
beforeAll(async () => { app = await getTestApp(); });

let seq = 0;
const nextId = (prefix: string) => `${prefix}-${Date.now().toString(36)}${(seq += 1)}`;
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('x'.repeat(300))]);

function seedProject(tenantId: string, name = 'École du Breuil') {
  const id = nextId('proj');
  fakeSupabaseAdmin.seed('projects', [{ id, tenant_id: tenantId, project_code: '26014', name }]);
  return id;
}
function seedBoard(tenantId: string, projectId: string) {
  const id = nextId('board');
  fakeSupabaseAdmin.seed('inspiration_boards', [{ id, tenant_id: tenantId, project_id: projectId, title: 'Façades', phase: 'APS' }]);
  return id;
}
function cabinet() {
  const tenantId = makeTenant();
  return { tenantId, ...makeUser(tenantId) };
}
const items = () => fakeSupabaseAdmin.getTable('inspiration_items') as any[];

const addImage = (token: string, fields: Record<string, string>) => {
  const req = request(app).post('/api/inspiration-items').set(authHeader(token));
  for (const [key, value] of Object.entries(fields)) req.field(key, value);
  return req.attach('file', JPEG, { filename: 'facade.jpg', contentType: 'image/jpeg' });
};
const copy = (token: string, id: string, body: Record<string, unknown>) =>
  request(app).post(`/api/inspiration-items/${id}/copy`).set(authHeader(token)).send(body);

describe('Ajout au catalogue sans affaire (page Catalogue, extension navigateur)', () => {
  it('range une image sans affaire quand `general` est demandé', async () => {
    const { token, tenantId } = cabinet();
    const res = await addImage(token, { general: '1', title: 'Claustra', source_url: 'https://exemple.fr/claustra', category: 'Façade' });
    expect(res.status).toBe(201);
    expect(res.body.item).toMatchObject({ tenant_id: tenantId, project_id: null, title: 'Claustra', source_url: 'https://exemple.fr/claustra' });
    expect(res.body.placement).toBeNull();
    expect(res.body.item.file_url).toContain(`${tenantId}/catalogue/inspiration/`);
  });

  it('garde un lien partagé sans image quand sa page est injoignable ou interne', async () => {
    const { token } = cabinet();
    const res = await request(app).post('/api/inspiration-items').set(authHeader(token))
      .send({ general: '1', title: 'Pavillon', source_url: 'http://127.0.0.1/pavillon', fetch_preview: '1' });
    expect(res.status).toBe(201);
    expect(res.body.item).toMatchObject({ title: 'Pavillon', source_url: 'http://127.0.0.1/pavillon', file_url: null });
  });

  it('refuse toujours une affaire oubliée, et une planche sans affaire', async () => {
    const { token, tenantId } = cabinet();
    expect((await addImage(token, { title: 'x' })).status).toBe(400);
    const boardId = seedBoard(tenantId, seedProject(tenantId));
    expect((await addImage(token, { general: '1', board_id: boardId })).status).toBe(400);
  });
});

describe('Lecture du catalogue', () => {
  it('rend les références de toutes les affaires du cabinet, jamais celles d’un autre', async () => {
    const mine = cabinet();
    const other = cabinet();
    const projectId = seedProject(mine.tenantId);
    seedProject(mine.tenantId, 'Affaire sans image');
    await addImage(mine.token, { project_id: projectId, title: 'A' });
    await addImage(mine.token, { general: '1', title: 'B' });
    await addImage(other.token, { general: '1', title: 'Secret' });

    const res = await request(app).get('/api/inspiration-catalogue').set(authHeader(mine.token));
    expect(res.status).toBe(200);
    expect(res.body.items.map((i: any) => i.title).sort()).toEqual(['A', 'B']);
    expect(res.body.projects).toEqual([{ id: projectId, name: 'École du Breuil', project_code: '26014' }]);
    expect(res.body.truncated).toBe(false);
  });

  it('exige une session', async () => {
    expect((await request(app).get('/api/inspiration-catalogue')).status).toBe(401);
  });
});

describe('Reprise dans une autre affaire', () => {
  it('copie le fichier : supprimer l’original ne casse pas la copie', async () => {
    const { token, tenantId } = cabinet();
    const from = seedProject(tenantId);
    const to = seedProject(tenantId, 'Médiathèque');
    const boardId = seedBoard(tenantId, to);
    const source = (await addImage(token, { project_id: from, title: 'Façade nord.jpg', category: 'Façade' })).body.item;

    const res = await copy(token, source.id, { project_id: to, board_id: boardId, phase: 'APS' });
    expect(res.status).toBe(201);
    expect(res.body.item).toMatchObject({ project_id: to, origin_item_id: source.id, title: 'Façade nord.jpg', category: 'Façade', phase: 'APS' });
    expect(res.body.placement).toMatchObject({ board_id: boardId, item_id: res.body.item.id });
    expect(res.body.item.file_url).not.toBe(source.file_url);

    await request(app).delete(`/api/inspiration-items/${source.id}`).set(authHeader(token)).expect(200);
    const path = res.body.item.file_url.split('/object/public/documents/')[1];
    const { data } = await fakeSupabaseAdmin.storage.from('documents').download(path);
    expect(Buffer.from(await data!.arrayBuffer()).equals(JPEG)).toBe(true);
  });

  it('ne crée pas de doublon, même depuis une copie de la même image', async () => {
    const { token, tenantId } = cabinet();
    const [a, b, c] = [seedProject(tenantId), seedProject(tenantId), seedProject(tenantId)];
    const source = (await addImage(token, { project_id: a, title: 'x' })).body.item;
    const inB = (await copy(token, source.id, { project_id: b })).body.item;
    const inC = (await copy(token, inB.id, { project_id: c })).body.item;
    expect(inC.origin_item_id).toBe(source.id);

    const again = await copy(token, inB.id, { project_id: c });
    expect(again.status).toBe(200);
    expect(again.body.item.id).toBe(inC.id);
    expect((await copy(token, inC.id, { project_id: a })).body.item.id).toBe(source.id);
    expect(items().filter(i => i.tenant_id === tenantId)).toHaveLength(3);
  });

  it('reprend un lien sans fichier', async () => {
    const { token, tenantId } = cabinet();
    const link = await request(app).post('/api/inspiration-items').set(authHeader(token))
      .send({ general: true, title: 'Page', source_url: 'https://exemple.fr/page' });
    const res = await copy(token, link.body.item.id, { project_id: seedProject(tenantId) });
    expect(res.status).toBe(201);
    expect(res.body.item).toMatchObject({ file_url: null, source_url: 'https://exemple.fr/page' });
  });

  it('refuse une référence, une affaire ou une planche d’un autre cabinet', async () => {
    const mine = cabinet();
    const other = cabinet();
    const project = seedProject(mine.tenantId);
    const foreignProject = seedProject(other.tenantId);
    const source = (await addImage(mine.token, { general: '1', title: 'x' })).body.item;
    const foreign = (await addImage(other.token, { general: '1', title: 'y' })).body.item;

    expect((await copy(mine.token, foreign.id, { project_id: project })).status).toBe(404);
    expect((await copy(mine.token, source.id, { project_id: foreignProject })).status).toBe(400);
    expect((await copy(mine.token, source.id, {})).status).toBe(400);
    expect((await copy(mine.token, source.id, { project_id: project, board_id: seedBoard(other.tenantId, foreignProject) })).status).toBe(400);
    expect(items().filter(i => i.project_id === project)).toHaveLength(0);
  });

  it('ne crée rien quand l’image d’origine est illisible', async () => {
    const { token, tenantId } = cabinet();
    const id = nextId('item');
    const project = seedProject(tenantId);
    fakeSupabaseAdmin.seed('inspiration_items', [{
      id, tenant_id: tenantId, project_id: null, title: 'Perdue', phase: 'ESQ', category: 'x',
      file_url: `https://x.supabase.co/storage/v1/object/public/documents/${tenantId}/absente.jpg`,
    }]);
    expect((await copy(token, id, { project_id: project })).status).toBe(502);
    expect(items().filter(i => i.project_id === project)).toHaveLength(0);
  });
});

describe('Modification d’une référence', () => {
  it('enregistre titre, description, phase et catégorie, et permet de vider la description', async () => {
    const { token } = cabinet();
    const { id } = (await addImage(token, { general: '1', title: 'x' })).body.item;
    const put = (body: object) => request(app).put(`/api/inspiration-items/${id}`).set(authHeader(token)).send(body);
    expect((await put({ title: 'Coursive', caption: 'Bois', phase: 'APD', category: 'Circulation' })).status).toBe(200);
    expect((await put({ caption: '' })).status).toBe(200);
    expect(items().find(i => i.id === id)).toMatchObject({ title: 'Coursive', caption: null, phase: 'APD', category: 'Circulation' });
  });
});
