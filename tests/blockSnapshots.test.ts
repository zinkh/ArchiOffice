// Instantanés avant remplacement, verrous de concurrence du BPU et du planning de chantier, `meetings` dans la synchro
// (suite de l'incident SELIA, 11/12/2026). Bout en bout sur l'application Express réelle et l'émulateur de base.
import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { SYNC_TABLES } from '../server/syncTables';
import { EXPORT_TABLES } from '../server/tenantExport';
import { SNAPSHOT_KEEP, takeSnapshot } from '../server/blockSnapshots';
import { revisionDuBloc, EMPTY_REPLACE_CODE } from '../server/blockReplaceGuard';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';

let app: Express;
beforeAll(async () => { app = await getTestApp(); });

const snaps = (tenantId: string, projectId: string, block?: string) =>
  fakeSupabaseAdmin.getTable('block_snapshots').filter(r => r.tenant_id === tenantId && r.project_id === projectId && (!block || r.block === block));
const gros = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `e${i}` }));

describe('meetings dans la synchronisation', () => {
  it('est dans SYNC_TABLES, donc dans l\'export du cabinet', () => {
    expect(SYNC_TABLES).toContain('meetings');
    expect(EXPORT_TABLES).toContain('meetings');
    expect(EXPORT_TABLES).toContain('block_snapshots');
  });
});

describe('instantanés avant remplacement : ACT', () => {
  const seed = (tenantId: string, projectId: string, n: number) =>
    fakeSupabaseAdmin.seed('act_data', [{ id: `act-${projectId}`, tenant_id: tenantId, project_id: projectId, consultation: { entreprises: gros(n), offres: [] }, companies: [], lots: [], updated_at: '2026-12-10T10:00:00.000Z' }]);

  it('une réduction forte est acceptée MAIS la consultation d\'avant est mise de côté', async () => {
    const tenantId = makeTenant(); const { token } = makeUser(tenantId);
    seed(tenantId, 'p-sn-act1', 20);
    const res = await request(app).put('/api/projects/p-sn-act1/act').set(authHeader(token)).send({ consultation: { entreprises: gros(2), offres: [] } });
    expect(res.status).toBe(200);
    const [snap] = snaps(tenantId, 'p-sn-act1', 'act_data');
    expect(snap.reason).toBe('remplacement_fort');
    expect(snap.content.consultation.entreprises).toHaveLength(20);
    expect(snap.items).toBeGreaterThanOrEqual(20);
  });

  it('un vidage confirmé est mis de côté avant d\'être écrit', async () => {
    const tenantId = makeTenant(); const { token } = makeUser(tenantId);
    seed(tenantId, 'p-sn-act2', 3);
    const res = await request(app).put('/api/projects/p-sn-act2/act?confirmEmpty=1').set(authHeader(token)).send({ consultation: { entreprises: [], offres: [] } });
    expect(res.status).toBe(200);
    expect(snaps(tenantId, 'p-sn-act2')[0].reason).toBe('vidage_confirme');
  });

  it('un vidage refusé ne prend aucun instantané, une modification normale non plus', async () => {
    const tenantId = makeTenant(); const { token } = makeUser(tenantId);
    seed(tenantId, 'p-sn-act3', 20);
    const refus = await request(app).put('/api/projects/p-sn-act3/act').set(authHeader(token)).send({ consultation: { entreprises: [], offres: [] } });
    expect(refus.status).toBe(409);
    const ok = await request(app).put('/api/projects/p-sn-act3/act').set(authHeader(token)).send({ consultation: { entreprises: gros(19), offres: [] } });
    expect(ok.status).toBe(200);
    expect(snaps(tenantId, 'p-sn-act3')).toHaveLength(0);
  });

  it('copie impossible : rien n\'est écrit (500 SNAPSHOT_FAILED)', async () => {
    const tenantId = makeTenant(); const { token } = makeUser(tenantId);
    seed(tenantId, 'p-sn-act4', 20);
    fakeSupabaseAdmin.breakTable('block_snapshots');
    try {
      const res = await request(app).put('/api/projects/p-sn-act4/act').set(authHeader(token)).send({ consultation: { entreprises: gros(1), offres: [] } });
      expect(res.status).toBe(500);
      expect(res.body.code).toBe('SNAPSHOT_FAILED');
      expect(fakeSupabaseAdmin.getTable('act_data').find(r => r.project_id === 'p-sn-act4')!.consultation.entreprises).toHaveLength(20);
    } finally { fakeSupabaseAdmin.unbreakTable('block_snapshots'); }
  });
});

describe('rétention des instantanés', () => {
  it(`ne garde que les ${SNAPSHOT_KEEP} derniers par (cabinet, affaire, bloc)`, async () => {
    const tenantId = makeTenant();
    for (let i = 0; i < SNAPSHOT_KEEP + 5; i++) {
      const r = await takeSnapshot(fakeSupabaseAdmin, { tenantId, projectId: 'p-keep', block: 'act_data', reason: 'remplacement_fort', content: { i } });
      expect(r.ok).toBe(true);
    }
    expect(snaps(tenantId, 'p-keep', 'act_data')).toHaveLength(SNAPSHOT_KEEP);
    // un autre bloc ou une autre affaire n'est pas touché
    await takeSnapshot(fakeSupabaseAdmin, { tenantId, projectId: 'p-keep', block: 'bpu_data', reason: 'remplacement_fort', content: { i: 1 } });
    expect(snaps(tenantId, 'p-keep', 'bpu_data')).toHaveLength(1);
  });
});

describe('BPU : verrou de concurrence et instantanés', () => {
  const doc = (n: number) => ({ id: 'new', projectId: 'p', titre: 'BPU', version: '1.0', dateCreation: '2026-01-01', statut: 'draft', marche: {}, tranches: [], lots: gros(n), TVA: 20 });

  it('la lecture rend l\'empreinte du document stocké, l\'écriture avec l\'empreinte courante passe', async () => {
    const tenantId = makeTenant(); const { token } = makeUser(tenantId);
    const cree = await request(app).put('/api/projects/p-bpu-v1/bpu').set(authHeader(token)).send({ document: doc(3) });
    expect(cree.status).toBe(201);
    const lu = await request(app).get('/api/projects/p-bpu-v1/bpu').set(authHeader(token));
    expect(typeof lu.body._rev).toBe('string');
    const ok = await request(app).put(`/api/projects/p-bpu-v1/bpu?baseRev=${lu.body._rev}`).set(authHeader(token)).send({ document: doc(4) });
    expect(ok.status).toBe(200);
    expect(ok.body._rev).not.toBe(lu.body._rev);
  });

  it('une empreinte périmée donne 409 DOC_STALE et rien n\'est écrit', async () => {
    const tenantId = makeTenant(); const { token } = makeUser(tenantId);
    await request(app).put('/api/projects/p-bpu-v2/bpu').set(authHeader(token)).send({ document: doc(3) });
    const lu = await request(app).get('/api/projects/p-bpu-v2/bpu').set(authHeader(token));
    // un autre écrivain passe
    await request(app).put('/api/projects/p-bpu-v2/bpu').set(authHeader(token)).send({ document: doc(5) });
    const stale = await request(app).put(`/api/projects/p-bpu-v2/bpu?baseRev=${lu.body._rev}`).set(authHeader(token)).send({ document: doc(2) });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe('DOC_STALE');
    expect(fakeSupabaseAdmin.getTable('bpu_data').find(r => r.project_id === 'p-bpu-v2')!.document.lots).toHaveLength(5);
  });

  it('une écriture d\'offre entre-temps ne fausse pas l\'empreinte du document', async () => {
    const tenantId = makeTenant(); const { token } = makeUser(tenantId);
    await request(app).put('/api/projects/p-bpu-v3/bpu').set(authHeader(token)).send({ document: doc(3) });
    const lu = await request(app).get('/api/projects/p-bpu-v3/bpu').set(authHeader(token));
    const ligne = fakeSupabaseAdmin.getTable('bpu_data').find(r => r.project_id === 'p-bpu-v3')!;
    ligne.offres = [{ id: 'o1' }]; ligne.updated_at = '2030-01-01T00:00:00.000Z'; // une route d'offres a écrit la ligne
    const ok = await request(app).put(`/api/projects/p-bpu-v3/bpu?baseRev=${lu.body._rev}`).set(authHeader(token)).send({ document: doc(4) });
    expect(ok.status).toBe(200);
    expect(revisionDuBloc(ligne.document)).toBe(ok.body._rev);
  });

  it('une réduction forte du BPU met l\'ancien document de côté', async () => {
    const tenantId = makeTenant(); const { token } = makeUser(tenantId);
    await request(app).put('/api/projects/p-bpu-v4/bpu').set(authHeader(token)).send({ document: doc(20) });
    const res = await request(app).put('/api/projects/p-bpu-v4/bpu').set(authHeader(token)).send({ document: doc(2) });
    expect(res.status).toBe(200);
    const [snap] = snaps(tenantId, 'p-bpu-v4', 'bpu_data');
    expect(snap.reason).toBe('remplacement_fort');
    expect(snap.content.document.lots).toHaveLength(20);
  });
});

describe('planning de chantier : verrou de concurrence et instantanés', () => {
  const seed = (tenantId: string, projectId: string, n: number) => {
    fakeSupabaseAdmin.seed('projects', [{ id: projectId, tenant_id: tenantId, name: 'P' }]);
    fakeSupabaseAdmin.seed('project_chantier_planning', [{ project_id: projectId, tenant_id: tenantId, data: { version: 1, taches: Array.from({ length: n }, (_, i) => ({ id: `t${i}`, lotId: "", libelle: `T${i}`, avancement: 0, source: "manuel", debut: '2026-01-05', fin: '2026-01-09' })), hypotheses: [], genereLe: null }, updated_at: '2026-12-10T10:00:00.000Z' }]);
  };
  const corps = (n: number) => ({ version: 1, taches: Array.from({ length: n }, (_, i) => ({ id: `t${i}`, lotId: "", libelle: `T${i}`, avancement: 0, source: "manuel", debut: '2026-01-05', fin: '2026-01-09' })), hypotheses: [] });

  it('baseUpdatedAt courant : écrit et rend la nouvelle date', async () => {
    const tenantId = makeTenant(); const { token } = makeUser(tenantId);
    seed(tenantId, 'p-pl-v1', 3);
    const res = await request(app).put('/api/projects/p-pl-v1/planning-chantier?baseUpdatedAt=2026-12-10T10:00:00.000Z').set(authHeader(token)).send(corps(3));
    expect(res.status).toBe(200);
    expect(res.body.updated_at).not.toBe('2026-12-10T10:00:00.000Z');
  });

  it('baseUpdatedAt périmé : 409 DOC_STALE, rien n\'est écrit', async () => {
    const tenantId = makeTenant(); const { token } = makeUser(tenantId);
    seed(tenantId, 'p-pl-v2', 3);
    const res = await request(app).put('/api/projects/p-pl-v2/planning-chantier?baseUpdatedAt=2026-01-01T00:00:00.000Z').set(authHeader(token)).send(corps(1));
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('DOC_STALE');
    expect(fakeSupabaseAdmin.getTable('project_chantier_planning').find(r => r.project_id === 'p-pl-v2')!.data.taches).toHaveLength(3);
  });

  it('sans baseUpdatedAt (anciens appelants) : écriture comme avant', async () => {
    const tenantId = makeTenant(); const { token } = makeUser(tenantId);
    seed(tenantId, 'p-pl-v3', 3);
    const res = await request(app).put('/api/projects/p-pl-v3/planning-chantier').set(authHeader(token)).send(corps(4));
    expect(res.status).toBe(200);
  });

  it('une réduction forte du planning met l\'ancien de côté ; un vidage non confirmé reste refusé', async () => {
    const tenantId = makeTenant(); const { token } = makeUser(tenantId);
    seed(tenantId, 'p-pl-v4', 20);
    const refus = await request(app).put('/api/projects/p-pl-v4/planning-chantier').set(authHeader(token)).send(corps(0));
    expect(refus.status).toBe(409);
    expect(refus.body.code).toBe(EMPTY_REPLACE_CODE);
    const ok = await request(app).put('/api/projects/p-pl-v4/planning-chantier').set(authHeader(token)).send(corps(2));
    expect(ok.status).toBe(200);
    const [snap] = snaps(tenantId, 'p-pl-v4', 'project_chantier_planning');
    expect(snap.content.data.taches).toHaveLength(20);
  });
});

describe('routes des instantanés', () => {
  it('liste, lit et crée, jamais d\'un autre cabinet', async () => {
    const tenantA = makeTenant(); const { token: tokenA } = makeUser(tenantA);
    fakeSupabaseAdmin.seed('projects', [{ id: 'p-snr', tenant_id: tenantA, name: 'P' }]);
    fakeSupabaseAdmin.seed('act_data', [{ id: 'a1', tenant_id: tenantA, project_id: 'p-snr', consultation: { entreprises: gros(3) }, companies: [], lots: [] }]);

    const cree = await request(app).post('/api/projects/p-snr/snapshots').set(authHeader(tokenA)).send({ block: 'act_data', reason: 'conflit_version_stockee' });
    expect(cree.status).toBe(201);
    const locale = await request(app).post('/api/projects/p-snr/snapshots').set(authHeader(tokenA)).send({ block: 'bpu_data', reason: 'conflit_version_locale', content: { document: { lots: gros(2) } } });
    expect(locale.status).toBe(201);

    const liste = await request(app).get('/api/projects/p-snr/snapshots?block=act_data').set(authHeader(tokenA));
    expect(liste.status).toBe(200);
    expect(liste.body.snapshots).toHaveLength(1);
    const un = await request(app).get(`/api/projects/p-snr/snapshots/${liste.body.snapshots[0].id}`).set(authHeader(tokenA));
    expect(un.body.content.consultation.entreprises).toHaveLength(3);

    const { token: tokenB } = makeUser(makeTenant());
    expect((await request(app).get('/api/projects/p-snr/snapshots').set(authHeader(tokenB))).status).toBe(404);
    expect((await request(app).get(`/api/projects/p-snr/snapshots/${liste.body.snapshots[0].id}`).set(authHeader(tokenB))).status).toBe(404);
    expect((await request(app).post('/api/projects/p-snr/snapshots').set(authHeader(tokenB)).send({ block: 'act_data', reason: 'conflit_version_stockee' })).status).toBe(404);
  });

  it('refuse un bloc ou un motif inconnu', async () => {
    const tenantId = makeTenant(); const { token } = makeUser(tenantId);
    fakeSupabaseAdmin.seed('projects', [{ id: 'p-snr2', tenant_id: tenantId, name: 'P' }]);
    expect((await request(app).post('/api/projects/p-snr2/snapshots').set(authHeader(token)).send({ block: 'users', reason: 'conflit_version_locale', content: {} })).status).toBe(400);
    expect((await request(app).post('/api/projects/p-snr2/snapshots').set(authHeader(token)).send({ block: 'act_data', reason: 'autre', content: {} })).status).toBe(400);
    expect((await request(app).get('/api/projects/p-snr2/snapshots?block=users').set(authHeader(token))).status).toBe(400);
  });
});
