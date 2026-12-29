import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';

let app: Express;

beforeAll(async () => {
  app = await getTestApp();
});

const activity = (tenantId: string, id: string, documentId: string) => ({
  id, tenant_id: tenantId, user_id: 'u1', user_name: 'Alice', action: 'Ajout du document "x"', target: 'x', target_id: documentId,
  target_type: 'document', category: 'Documents', created_at: new Date().toISOString(), likes_count: 0, archived_at: null,
});

describe("GET /api/feed : affaire de chaque activité", () => {
  it("donne l'affaire du document, et rien pour un document sans affaire, supprimé ou d'un autre cabinet", async () => {
    const tenantId = makeTenant();
    const other = makeTenant();
    const { token } = makeUser(tenantId);
    fakeSupabaseAdmin.seed('projects', [
      { id: 'fp-1', tenant_id: tenantId, name: 'Projet A' },
      { id: 'fp-2', tenant_id: other, name: 'Projet étranger' },
    ]);
    fakeSupabaseAdmin.seed('documents', [
      { id: 'fd-1', tenant_id: tenantId, project_id: 'fp-1' },
      { id: 'fd-2', tenant_id: tenantId, project_id: null },
      { id: 'fd-3', tenant_id: other, project_id: 'fp-2' },
    ]);
    fakeSupabaseAdmin.seed('activities', ['fd-1', 'fd-2', 'fd-3', 'fd-supprime'].map(d => activity(tenantId, `act-${d}`, d)));

    const res = await request(app).get('/api/feed').set(authHeader(token));
    expect(res.status).toBe(200);
    const byId = new Map(res.body.map((i: any) => [i.id, i]));
    expect(byId.get('act-fd-1')).toMatchObject({ project_id: 'fp-1', project_name: 'Projet A' });
    for (const d of ['fd-2', 'fd-3', 'fd-supprime']) {
      expect(byId.get(`act-${d}`)).toMatchObject({ project_id: null, project_name: null });
    }
  });
});
