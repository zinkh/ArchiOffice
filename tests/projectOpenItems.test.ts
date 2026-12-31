// Pastilles des affaires ouvertes (server/routes/projectOpenItems.ts).
import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';

let app: Express;
beforeAll(async () => { app = await getTestApp(); });

const get = (ids: string[], token: string) =>
  request(app).get(`/api/open-items?project_ids=${ids.join(',')}`).set(authHeader(token));

function seed() {
  const tenantId = makeTenant();
  const { token } = makeUser(tenantId);
  const [etudes, det, aor] = ['etudes', 'det', 'aor'].map(p => `${p}-${tenantId}`);
  let n = 0;
  const row = (project_id: string, extra: object) => ({ id: `${tenantId}-${++n}`, tenant_id: tenantId, project_id, ...extra });
  fakeSupabaseAdmin.seed('project_phase_history', [
    row(det, { phase: 'ACT', exited_at: '2026-10-01' }), row(det, { phase: 'DET', exited_at: null }), row(aor, { phase: 'AOR', exited_at: null }),
  ]);
  fakeSupabaseAdmin.seed('tasks', [
    row(etudes, { status: 'todo', dismissed_at: null }), row(etudes, { status: null, dismissed_at: null }), row(etudes, { status: 'done', dismissed_at: null }),
    row(etudes, { status: 'todo', dismissed_at: '2026-12-01T00:00:00Z' }), row(det, { status: 'todo', dismissed_at: null }),
  ]);
  fakeSupabaseAdmin.seed('observations', [row(det, { statut: 'À faire' }), row(det, { statut: 'Urgent' }), row(det, { statut: 'En cours' }), row(det, { statut: 'Levée' })]);
  fakeSupabaseAdmin.seed('reserves', [
    row(aor, { status: 'A faire' }), row(aor, { status: 'Levée' }), row(aor, { status: 'Quitus Transmis' }), row(aor, { status: 'Pour mémoire' }),
  ]);
  return { token, etudes, det, aor };
}

describe('GET /api/open-items', () => {
  it('compte, pour chaque affaire, ce que demande sa phase en cours', async () => {
    const { token, etudes, det, aor } = seed();
    expect((await get([etudes, det, aor], token)).body).toEqual({
      [etudes]: { type: 'taches', count: 2 }, [det]: { type: 'remarques', count: 3 }, [aor]: { type: 'reserves', count: 1 },
    });
  });
  it('ne révèle rien d’un autre cabinet et borne la demande', async () => {
    const { det } = seed();
    const other = makeUser(makeTenant());
    expect((await get([det], other.token)).body).toEqual({ [det]: { type: 'taches', count: 0 } });
    expect((await get([], other.token)).status).toBe(400);
    expect((await get(Array.from({ length: 11 }, (_, i) => `p${i}`), other.token)).status).toBe(400);
  });
});
