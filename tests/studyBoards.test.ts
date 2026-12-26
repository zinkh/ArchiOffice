// Tableaux d'étude : server/routes/studyBoards.ts.
import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';

let app: Express;
beforeAll(async () => { app = await getTestApp(); });

let seq = 0;
const nextId = (prefix: string) => `${prefix}-${Date.now().toString(36)}${(seq += 1)}`;

function cabinet() {
  const tenantId = makeTenant();
  const user = makeUser(tenantId);
  const projectId = nextId('proj');
  fakeSupabaseAdmin.seed('projects', [{ id: projectId, tenant_id: tenantId, name: 'École' }]);
  return { tenantId, projectId, auth: authHeader(user.token) };
}

const note = (id: string) => ({ id, type: 'note', x: 0, y: 0, w: 200, h: 160, text: 'Idée' });
const scene = (...ids: string[]) => ({ version: 1, nodes: ids.map(note), edges: [] });

async function createBoard(c: ReturnType<typeof cabinet>) {
  const res = await request(app).post(`/api/projects/${c.projectId}/study-boards`).set(c.auth).send({ title: 'Esquisses' });
  expect(res.status).toBe(201);
  return res.body as { id: string; revision: number };
}
const put = (c: ReturnType<typeof cabinet>, id: string, body: object, query = '') =>
  request(app).put(`/api/study-boards/${id}${query}`).set(c.auth).send(body);
const read = (c: ReturnType<typeof cabinet>, id: string) => request(app).get(`/api/study-boards/${id}`).set(c.auth);

describe('Tableaux d’étude', () => {
  it('crée, liste, enregistre et relit un tableau', async () => {
    const c = cabinet();
    const board = await createBoard(c);
    const saved = await put(c, board.id, { scene: scene('a'), baseRevision: board.revision });
    expect(saved.status).toBe(200);
    expect(saved.body.revision).toBe(board.revision + 1);
    expect((await read(c, board.id)).body.scene.nodes).toHaveLength(1);
    const list = await request(app).get(`/api/projects/${c.projectId}/study-boards`).set(c.auth);
    expect(list.body).toMatchObject({ available: true, boards: [{ id: board.id, title: 'Esquisses' }] });
  });

  it('ne montre ni ne modifie le tableau d’un autre cabinet', async () => {
    const mine = cabinet();
    const other = cabinet();
    const board = await createBoard(mine);
    expect((await read(other, board.id)).status).toBe(404);
    expect((await put(other, board.id, { scene: scene('a'), baseRevision: 1 })).status).toBe(404);
    expect((await request(app).get(`/api/projects/${mine.projectId}/study-boards`).set(other.auth)).status).toBe(404);
  });

  it('refuse un contenu illisible et une révision périmée, sans rien écrire', async () => {
    const c = cabinet();
    const board = await createBoard(c);
    expect((await put(c, board.id, { scene: { nodes: [{ id: 'x' }], edges: [] }, baseRevision: 1 })).status).toBe(400);
    await put(c, board.id, { scene: scene('a'), baseRevision: 1 });
    const stale = await put(c, board.id, { scene: scene('b'), baseRevision: 1 });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe('DOC_STALE');
    expect((await read(c, board.id)).body.scene.nodes[0].id).toBe('a');
  });

  it('refuse de remplacer un tableau rempli par du vide sans confirmation', async () => {
    const c = cabinet();
    const board = await createBoard(c);
    await put(c, board.id, { scene: scene('a'), baseRevision: 1 });
    const refused = await put(c, board.id, { scene: scene(), baseRevision: 2 });
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe('EMPTY_REPLACE_REFUSED');
    expect((await read(c, board.id)).body.scene.nodes).toHaveLength(1);
    const confirmed = await put(c, board.id, { scene: scene(), baseRevision: 2 }, '?confirmEmpty=1');
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.scene.nodes).toHaveLength(0);
  });
});
