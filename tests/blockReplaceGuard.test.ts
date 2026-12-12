// Garde-fou contre l'écrasement à vide d'un bloc entier (incident SELIA, 11/12/2026) : unitaires du garde puis
// scénarios bout en bout sur les routes ACT, DPGF et BPU (refus sans confirmation, acceptation avec, concurrence,
// isolation entre cabinets, première ouverture légitime).
import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { contentCount, isEmptyBlock, wouldEmptyBlock, isStrongShrink, emptyConfirmed, EMPTY_REPLACE_CODE } from '../server/blockReplaceGuard';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';

let app: Express;
beforeAll(async () => { app = await getTestApp(); });

const consultationPleine = () => ({
  objet: 'x', entreprises: [{ id: 'e1' }, { id: 'e2' }], offres: [{ id: 'o1' }], documents: [{ id: 'd1' }],
});

describe('blockReplaceGuard : unitaires', () => {
  it('compte les éléments, pas les valeurs simples', () => {
    expect(contentCount({ taux: 20, nom: 'a', liste: [] })).toBe(0);
    expect(contentCount({ a: [1, 2], b: { c: [3] } })).toBe(3);
    expect(contentCount(null)).toBe(0);
  });
  it('lit une chaîne JSON', () => {
    expect(contentCount(JSON.stringify({ lots: [{ id: 1 }] }))).toBe(1);
    expect(contentCount('texte libre')).toBe(0);
  });
  it('vider un bloc non vide est détecté, le reste non', () => {
    expect(wouldEmptyBlock(consultationPleine(), { entreprises: [] })).toBe(true);
    expect(wouldEmptyBlock({}, { entreprises: [] })).toBe(false);
    expect(wouldEmptyBlock(consultationPleine(), consultationPleine())).toBe(false);
    expect(isEmptyBlock([])).toBe(true);
  });
  it('réduction forte', () => {
    const grand = { l: Array.from({ length: 20 }, (_, i) => i) };
    expect(isStrongShrink(grand, { l: [1] })).toBe(true);
    expect(isStrongShrink(grand, { l: grand.l.slice(0, 15) })).toBe(false);
  });
  it('confirmation explicite', () => {
    expect(emptyConfirmed({ query: { confirmEmpty: '1' } } as any)).toBe(true);
    expect(emptyConfirmed({ query: {} } as any)).toBe(false);
  });
});

describe('PUT /api/projects/:id/act', () => {
  const seed = (tenantId: string, projectId: string, updated_at = '2026-12-10T10:00:00.000Z') =>
    fakeSupabaseAdmin.seed('act_data', [{ id: `act-${projectId}`, tenant_id: tenantId, project_id: projectId, consultation: consultationPleine(), companies: [], lots: [], updated_at }]);

  it('refuse (409) de remplacer une consultation non vide par du vide, sans rien écrire', async () => {
    const tenantId = makeTenant(); const { token } = makeUser(tenantId);
    seed(tenantId, 'p-act1');
    const res = await request(app).put('/api/projects/p-act1/act').set(authHeader(token)).send({ consultation: { entreprises: [], offres: [] } });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe(EMPTY_REPLACE_CODE);
    const ligne = fakeSupabaseAdmin.getTable('act_data').find(r => r.project_id === 'p-act1')!;
    expect(ligne.consultation.entreprises).toHaveLength(2);
  });

  it('accepte le vidage avec confirmation explicite', async () => {
    const tenantId = makeTenant(); const { token } = makeUser(tenantId);
    seed(tenantId, 'p-act2');
    const res = await request(app).put('/api/projects/p-act2/act?confirmEmpty=1').set(authHeader(token)).send({ consultation: { entreprises: [], offres: [] } });
    expect(res.status).toBe(200);
    expect(fakeSupabaseAdmin.getTable('act_data').find(r => r.project_id === 'p-act2')!.consultation.entreprises).toEqual([]);
  });

  it('accepte une modification normale non vide', async () => {
    const tenantId = makeTenant(); const { token } = makeUser(tenantId);
    seed(tenantId, 'p-act3');
    const res = await request(app).put('/api/projects/p-act3/act').set(authHeader(token)).send({ consultation: { ...consultationPleine(), objet: 'y' } });
    expect(res.status).toBe(200);
  });

  it('refuse (409 DOC_STALE) une écriture fondée sur une version périmée', async () => {
    const tenantId = makeTenant(); const { token } = makeUser(tenantId);
    seed(tenantId, 'p-act4');
    const res = await request(app).put('/api/projects/p-act4/act').set(authHeader(token))
      .send({ consultation: consultationPleine(), base_updated_at: '2026-01-01T00:00:00.000Z' });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('DOC_STALE');
  });

  it('accepte une écriture fondée sur la version courante', async () => {
    const tenantId = makeTenant(); const { token } = makeUser(tenantId);
    seed(tenantId, 'p-act5');
    const res = await request(app).put('/api/projects/p-act5/act').set(authHeader(token))
      .send({ consultation: { ...consultationPleine(), objet: 'z' }, base_updated_at: '2026-12-10T10:00:00.000Z' });
    expect(res.status).toBe(200);
  });

  it('un projet sans ligne : lecture null puis première écriture (même vide) légitime', async () => {
    const tenantNeuf = makeTenant();
    const { token } = makeUser(tenantNeuf);
    fakeSupabaseAdmin.seed('projects', [{ id: 'p-act-neuf', tenant_id: tenantNeuf, name: 'Neuf', client: 'x', status: 'Planning' }]);
    const lu = await request(app).get('/api/projects/p-act-neuf/act').set(authHeader(token));
    expect(lu.status).toBe(200);
    expect(lu.body).toBeNull();
    const cree = await request(app).put('/api/projects/p-act-neuf/act').set(authHeader(token)).send({ consultation: { entreprises: [] } });
    expect(cree.status).toBe(201);
  });

  it('isolation : un autre cabinet ne lit ni ne vide la consultation', async () => {
    const tenantA = makeTenant(); seed(tenantA, 'p-act-a');
    const { token: tokenB } = makeUser(makeTenant());
    const lu = await request(app).get('/api/projects/p-act-a/act').set(authHeader(tokenB));
    expect(lu.body).toBeNull();
    await request(app).put('/api/projects/p-act-a/act').set(authHeader(tokenB)).send({ consultation: { entreprises: [] } });
    expect(fakeSupabaseAdmin.getTable('act_data').find(r => r.tenant_id === tenantA && r.project_id === 'p-act-a')!.consultation.entreprises).toHaveLength(2);
  });
});

const dpgfVide = () => ({ id: 'x', projectId: 'p', titre: 'D', lots: [] });
const dpgfPlein = () => ({ id: 'x', projectId: 'p', titre: 'D', lots: [{ id: 'l1', chapitres: [{ id: 'c1', lignes: [{ id: 'a1' }] }] }] });

describe('POST /api/projects/:id/dpgf', () => {
  it('refuse de vider un DPGF non vide, accepte avec confirmation', async () => {
    const tenantId = makeTenant(); const { token } = makeUser(tenantId);
    fakeSupabaseAdmin.seed('dpgfs', [{ id: 'dg1', tenant_id: tenantId, project_id: 'p-dg1', data: JSON.stringify(dpgfPlein()), offres: [] }]);
    const refus = await request(app).post('/api/projects/p-dg1/dpgf').set(authHeader(token)).send(dpgfVide());
    expect(refus.status).toBe(409);
    expect(refus.body.code).toBe(EMPTY_REPLACE_CODE);
    expect(JSON.parse(fakeSupabaseAdmin.getTable('dpgfs').find(r => r.project_id === 'p-dg1')!.data).lots).toHaveLength(1);
    const ok = await request(app).post('/api/projects/p-dg1/dpgf?confirmEmpty=1').set(authHeader(token)).send(dpgfVide());
    expect(ok.status).toBeLessThan(300);
  });
  it('un projet sans DPGF accepte un premier document vide', async () => {
    const { token } = makeUser(makeTenant());
    const res = await request(app).post('/api/projects/p-dg-neuf/dpgf').set(authHeader(token)).send(dpgfVide());
    expect(res.status).toBeLessThan(300);
  });
});

describe('PUT /api/projects/:id/bpu', () => {
  const doc = (lots: unknown[]) => ({ id: 'new', projectId: 'p', titre: 'BPU', version: '1.0', dateCreation: '2026-01-01', statut: 'draft', marche: {}, tranches: [], lots, TVA: 20 });
  it('refuse de vider un BPU non vide, accepte avec confirmation', async () => {
    const tenantId = makeTenant(); const { token } = makeUser(tenantId);
    await request(app).put('/api/projects/p-bpu1/bpu').set(authHeader(token)).send({ document: doc([{ id: 'l1', chapitres: [{ id: 'c', lignes: [{ id: 'a' }] }] }]) });
    const refus = await request(app).put('/api/projects/p-bpu1/bpu').set(authHeader(token)).send({ document: doc([]) });
    expect(refus.status).toBe(409);
    expect(refus.body.code).toBe(EMPTY_REPLACE_CODE);
    const ok = await request(app).put('/api/projects/p-bpu1/bpu?confirmEmpty=1').set(authHeader(token)).send({ document: doc([]) });
    expect(ok.status).toBe(200);
  });
});

describe('PUT /api/projects/:id/planning-chantier', () => {
  it('refuse de vider un planning qui porte des tâches, accepte avec confirmation', async () => {
    const tenantId = makeTenant(); const { token } = makeUser(tenantId);
    fakeSupabaseAdmin.seed('projects', [{ id: 'p-pl1', tenant_id: tenantId, name: 'P' }]);
    fakeSupabaseAdmin.seed('project_chantier_planning', [{ project_id: 'p-pl1', tenant_id: tenantId, data: { version: 1, taches: [{ id: 't1' }], hypotheses: [], genereLe: null }, updated_at: '2026-12-10T10:00:00.000Z' }]);
    const refus = await request(app).put('/api/projects/p-pl1/planning-chantier').set(authHeader(token)).send({ version: 1, taches: [], hypotheses: [] });
    expect(refus.status).toBe(409);
    expect(refus.body.code).toBe(EMPTY_REPLACE_CODE);
    expect(fakeSupabaseAdmin.getTable('project_chantier_planning').find(r => r.project_id === 'p-pl1')!.data.taches).toHaveLength(1);
    const ok = await request(app).put('/api/projects/p-pl1/planning-chantier?confirmEmpty=1').set(authHeader(token)).send({ version: 1, taches: [], hypotheses: [] });
    expect(ok.status).toBe(200);
  });
});
