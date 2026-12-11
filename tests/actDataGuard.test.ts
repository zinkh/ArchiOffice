// Garde-fou de PUT /api/projects/:id/act : jamais d'effacement silencieux des entreprises consultées.
import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';
import { ACT_PERIME_CODE, ACT_VIDAGE_CODE, compterEntreprises, ecritureActPerimee, jugerEcritureAct } from '../server/actConsultationGuard';

let app: Express;
beforeAll(async () => { app = await getTestApp(); });

const entreprises = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `e${i}`, nom: `Ent ${i}`, lots_ids: [] }));
function seed(tenantId: string, projectId: string, n: number) {
  fakeSupabaseAdmin.seed('projects', [{ id: projectId, tenant_id: tenantId, name: 'SELIA', client: 'x', status: 'Planning' }]);
  fakeSupabaseAdmin.seed('act_data', [{ id: `act-${projectId}`, project_id: projectId, tenant_id: tenantId, consultation: { entreprises: entreprises(n), offres: [] }, act_phase: 'collecte' }]);
}

describe('jugerEcritureAct (pur)', () => {
  it('refuse de vider une consultation qui a des entreprises', () => {
    expect(jugerEcritureAct({ entreprises: entreprises(3) }, { consultation: { entreprises: [] } })).toEqual({ refuse: true, entreprises_enregistrees: 3 });
  });
  it('accepte avec confirm_vider, sans consultation dans le corps, ou si rien à perdre', () => {
    expect(jugerEcritureAct({ entreprises: entreprises(3) }, { consultation: { entreprises: [] }, confirm_vider: true }).refuse).toBe(false);
    expect(jugerEcritureAct({ entreprises: entreprises(3) }, { companies: [] }).refuse).toBe(false);
    expect(jugerEcritureAct(null, { consultation: { entreprises: [] } }).refuse).toBe(false);
    expect(jugerEcritureAct({ entreprises: entreprises(3) }, { consultation: { entreprises: entreprises(1) } }).refuse).toBe(false);
  });
  it('compte 0 pour une valeur illisible', () => { expect(compterEntreprises('x')).toBe(0); expect(compterEntreprises(undefined)).toBe(0); });
});

describe('PUT /api/projects/:id/act', () => {
  it('refuse en 409 un enregistrement qui viderait les entreprises, sans rien écrire', async () => {
    const t = makeTenant(); const { token } = makeUser(t); seed(t, 'g1', 80);
    const r = await request(app).put('/api/projects/g1/act').set(authHeader(token)).send({ consultation: { entreprises: [], questions: [] }, act_phase: 'preparation' });
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ code: ACT_VIDAGE_CODE, entreprises_enregistrees: 80 });
    const row = fakeSupabaseAdmin.getTable('act_data').find((x: any) => x.project_id === 'g1');
    expect(row!.consultation.entreprises).toHaveLength(80);
    expect(row!.act_phase).toBe('collecte');
  });

  it('accepte le vidage explicitement confirmé', async () => {
    const t = makeTenant(); const { token } = makeUser(t); seed(t, 'g2', 2);
    const r = await request(app).put('/api/projects/g2/act').set(authHeader(token)).send({ consultation: { entreprises: [] }, confirm_vider: true });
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
    const r = await request(app).put('/api/projects/g4/act').set(authHeader(token)).send({ consultation: { entreprises: [] }, confirm_vider: true });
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
    expect(perime.body.code).toBe(ACT_PERIME_CODE);
    expect(fakeSupabaseAdmin.getTable('act_data').find((x: any) => x.project_id === 'g5')!.consultation.x).toBeUndefined();
    const ok = await put({ consultation: { entreprises: entreprises(2), x: 1 }, base_updated_at: '2026-12-11T10:00:00.000Z' });
    expect(ok.status).toBe(200);
    expect(ok.body.updated_at).not.toBe('2026-12-11T10:00:00.000Z');
    // sans base_updated_at : comportement d'avant
    expect((await put({ consultation: { entreprises: entreprises(2), x: 2 } })).status).toBe(200);
  });
});

describe('ecritureActPerimee (pur)', () => {
  it('ne juge que les écritures de consultation qui portent une base', () => {
    expect(ecritureActPerimee('2026-01-01T00:00:00Z', { consultation: {}, base_updated_at: '2026-01-02T00:00:00Z' })).toBe(true);
    expect(ecritureActPerimee('2026-01-01T00:00:00Z', { consultation: {}, base_updated_at: '2026-01-01T00:00:00.000Z' })).toBe(false);
    expect(ecritureActPerimee('2026-01-01T00:00:00Z', { consultation: {} })).toBe(false);
    expect(ecritureActPerimee('2026-01-01T00:00:00Z', { companies: [], base_updated_at: 'x' })).toBe(false);
    expect(ecritureActPerimee(null, { consultation: {}, base_updated_at: 'x' })).toBe(false);
  });
});
