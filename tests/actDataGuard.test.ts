// Garde-fou de PUT /api/projects/:id/act : jamais d'effacement silencieux des entreprises consultées.
import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';

let app: Express;
beforeAll(async () => { app = await getTestApp(); });

const entreprises = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `e${i}`, nom: `Ent ${i}`, lots_ids: [] }));
function seed(tenantId: string, projectId: string, n: number) {
  fakeSupabaseAdmin.seed('projects', [{ id: projectId, tenant_id: tenantId, name: 'SELIA', client: 'x', status: 'Planning' }]);
  fakeSupabaseAdmin.seed('act_data', [{ id: `act-${projectId}`, project_id: projectId, tenant_id: tenantId, consultation: { entreprises: entreprises(n), offres: [] }, act_phase: 'collecte' }]);
}

describe('PUT /api/projects/:id/act', () => {
  it('refuse en 409 un enregistrement qui viderait les entreprises, sans rien écrire', async () => {
    const t = makeTenant(); const { token } = makeUser(t); seed(t, 'g1', 80);
    const r = await request(app).put('/api/projects/g1/act').set(authHeader(token)).send({ consultation: { entreprises: [], questions: [] }, act_phase: 'preparation' });
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ code: 'EMPTY_REPLACE_REFUSED' });
    const row = fakeSupabaseAdmin.getTable('act_data').find((x: any) => x.project_id === 'g1');
    expect(row!.consultation.entreprises).toHaveLength(80);
    expect(row!.act_phase).toBe('collecte');
  });

  it('accepte le vidage explicitement confirmé', async () => {
    const t = makeTenant(); const { token } = makeUser(t); seed(t, 'g2', 2);
    const r = await request(app).put('/api/projects/g2/act?confirmEmpty=1').set(authHeader(token)).send({ consultation: { entreprises: [] } });
    expect(r.status).toBe(200);
    expect(fakeSupabaseAdmin.getTable('act_data').find((x: any) => x.project_id === 'g2')!.consultation.entreprises).toHaveLength(0);
  });

  it('une écriture ordinaire (entreprises conservées) passe', async () => {
    const t = makeTenant(); const { token } = makeUser(t); seed(t, 'g3', 2);
    const r = await request(app).put('/api/projects/g3/act').set(authHeader(token)).send({ consultation: { entreprises: entreprises(1) } });
    expect(r.status).toBe(200);
  });

  it("l'isolation entre cabinets tient : un autre cabinet ne voit ni n'écrase rien", async () => {
    const t1 = makeTenant(); const t2 = makeTenant(); const { token } = makeUser(t2); seed(t1, 'g4', 5);
    const r = await request(app).put('/api/projects/g4/act?confirmEmpty=1').set(authHeader(token)).send({ consultation: { entreprises: [] } });
    expect([403, 404]).toContain(r.status);
    expect(fakeSupabaseAdmin.getTable('act_data').find((x: any) => x.project_id === 'g4')!.consultation.entreprises).toHaveLength(5);
  });

  it('concurrence optimiste : refuse une écriture dont la lecture est périmée, accepte la lecture à jour', async () => {
    const t = makeTenant(); const { token } = makeUser(t); seed(t, 'g5', 2);
    const ligne = fakeSupabaseAdmin.getTable('act_data').find((x: any) => x.project_id === 'g5')!;
    ligne.updated_at = '2026-12-11T10:00:00.000Z';
    const put = (corps: object) => request(app).put('/api/projects/g5/act').set(authHeader(token)).send(corps);
    const perime = await put({ consultation: { entreprises: entreprises(2), x: 1 }, base_updated_at: '2026-12-11T09:00:00.000Z' });
    expect(perime.status).toBe(409);
    expect(perime.body.code).toBe('DOC_STALE');
    expect(fakeSupabaseAdmin.getTable('act_data').find((x: any) => x.project_id === 'g5')!.consultation.x).toBeUndefined();
    const ok = await put({ consultation: { entreprises: entreprises(2), x: 1 }, base_updated_at: '2026-12-11T10:00:00.000Z' });
    expect(ok.status).toBe(200);
    expect(ok.body.updated_at).not.toBe('2026-12-11T10:00:00.000Z');
    // sans base_updated_at : comportement d'avant
    expect((await put({ consultation: { entreprises: entreprises(2), x: 2 } })).status).toBe(200);
  });
});
