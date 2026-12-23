// Prévisionnel d'honoraires calculé : lecture du planning, étanchéité entre cabinets et rôles limités.
import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';

let app: Express;
beforeAll(async () => { app = await getTestApp(); });

const URL = '/api/honoraires-previsionnel';

function monter() {
  const tenantId = makeTenant();
  const { token } = makeUser(tenantId);
  const id = `prev-${tenantId}`;
  fakeSupabaseAdmin.seed('projects', [
    { id, tenant_id: tenantId, name: 'École des Tilleuls', project_code: '27001', remuneration: 9000 },
    { id: `${id}-arch`, tenant_id: tenantId, name: 'Archivée', remuneration: 5000, archived_at: '2026-01-01' },
  ]);
  fakeSupabaseAdmin.seed('contrats_moe', [{
    id: `c-${id}`, tenant_id: tenantId, project_id: id, status: 'Signé', created_at: '2026-01-01',
    missions_list: [{ id: 'esquisse', name: 'Esquisse', pct: 40, incluse: true }, { id: 'visa', name: 'Visa', pct: 60, incluse: true }],
  }]);
  fakeSupabaseAdmin.seed('avenants_moe', [
    { id: `a1-${id}`, tenant_id: tenantId, contrat_moe_id: `c-${id}`, status: 'approved', montant_devis_accepte: 1000 },
    { id: `a2-${id}`, tenant_id: tenantId, contrat_moe_id: `c-${id}`, status: 'draft', montant_devis_accepte: 7000 },
  ]);
  fakeSupabaseAdmin.seed('milestones', [
    { id: `m1-${id}`, tenant_id: tenantId, project_id: id, title: 'Esquisse', due_date: '2027-01-01', duration_days: 31, dependencies: [] },
    { id: `m2-${id}`, tenant_id: tenantId, project_id: id, title: 'Visa', due_date: '2027-01-10', duration_days: 59, dependencies: `["m1-${id}"]` },
  ]);
  return { tenantId, token, id };
}

describe("Prévisionnel d'honoraires calculé", () => {
  it('calcule les règlements par mission, avenant approuvé compris, sans les affaires archivées', async () => {
    const { token, id } = monter();
    const r = await request(app).get(URL).set(authHeader(token));
    expect(r.status).toBe(200);
    expect(r.body.projets).toEqual([{ id, name: 'École des Tilleuls', project_code: '27001', reference: null }]);
    expect(r.body.affaires).toHaveLength(1);
    expect(r.body.affaires[0].missions.map((m: any) => [m.code, m.reglements.map((x: any) => [x.mois, x.montant])])).toEqual([
      ['ESQ', [['2027-01', 4000]]], ['VISA', [['2027-02', 3000], ['2027-03', 3000]]],
    ]);
  });

  it("ne montre rien d'un autre cabinet", async () => {
    const a = monter();
    const b = monter();
    const r = await request(app).get(URL).set(authHeader(a.token));
    expect(JSON.stringify(r.body)).not.toContain(b.tenantId);
  });

  it('refuse un chef de projet', async () => {
    const { tenantId } = monter();
    const { token } = makeUser(tenantId, 'pm');
    expect((await request(app).get(URL).set(authHeader(token))).status).toBe(403);
  });
});
