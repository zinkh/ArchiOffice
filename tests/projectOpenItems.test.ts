// Pastille des onglets d'une affaire (server/routes/projectOpenItems.ts).
import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';

let app: Express;
beforeAll(async () => { app = await getTestApp(); });

const get = (projectId: string, type: string, token: string) =>
  request(app).get(`/api/projects/${projectId}/open-items?type=${type}`).set(authHeader(token));

function seed() {
  const tenantId = makeTenant();
  const { token } = makeUser(tenantId);
  const projectId = `p-${tenantId}`;
  const row = (id: string, extra: object) => ({ id: `${id}-${tenantId}`, tenant_id: tenantId, project_id: projectId, dismissed_at: null, ...extra });
  fakeSupabaseAdmin.seed('projects', [{ id: projectId, tenant_id: tenantId, name: 'Affaire A' }]);
  fakeSupabaseAdmin.seed('tasks', [
    row('t1', { status: 'todo' }), row('t2', { status: null }), row('t3', { status: 'done' }),
    row('t4', { status: 'todo', dismissed_at: '2026-12-01T00:00:00Z' }), row('t5', { status: 'todo', project_id: 'autre' }),
  ]);
  fakeSupabaseAdmin.seed('observations', [row('o1', { statut: 'À faire' }), row('o2', { statut: 'Urgent' }), row('o3', { statut: 'Levée' })]);
  fakeSupabaseAdmin.seed('reserves', [
    row('r1', { status: 'A faire' }), row('r2', { status: 'Levée' }), row('r3', { status: 'Quitus Transmis' }), row('r4', { status: 'Pour mémoire' }),
  ]);
  return { token, projectId };
}

describe('GET /api/projects/:id/open-items', () => {
  it('compte ce qui reste à résoudre, par type', async () => {
    const { token, projectId } = seed();
    expect((await get(projectId, 'taches', token)).body).toEqual({ type: 'taches', count: 2 });
    expect((await get(projectId, 'remarques', token)).body).toEqual({ type: 'remarques', count: 2 });
    expect((await get(projectId, 'reserves', token)).body).toEqual({ type: 'reserves', count: 1 });
  });
  it('ne compte rien d’un autre cabinet et refuse un type inconnu', async () => {
    const { projectId } = seed();
    const other = makeUser(makeTenant());
    expect((await get(projectId, 'reserves', other.token)).body.count).toBe(0);
    expect((await get(projectId, 'factures', other.token)).status).toBe(400);
  });
});
