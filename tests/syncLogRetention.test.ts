// Rétention de sync_log (issue #768) : purge à 30 jours par défaut, compaction de la ligne `dpgfs` quand une
// version est figée (nouvel indice), jamais sur un instantané automatique, et sans jamais faire perdre la version.
import { beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';
import {
  DEFAULT_INTERVAL_HOURS, DEFAULT_RETENTION_DAYS, compactSyncLogRow, purgeSyncLog, retentionDays,
  retentionIntervalHours, startSyncLogRetention,
} from '../server/syncLogRetention';

let app: Express;
beforeAll(async () => { app = await getTestApp(); });

const DAY = 86_400_000;
const daysAgo = (n: number) => new Date(Date.now() - n * DAY).toISOString();
const admin = fakeSupabaseAdmin as any;

let nextId = 1;
function log(tenantId: string, table: string, rowId: string, loggedAt = new Date().toISOString()) {
  const id = nextId++;
  fakeSupabaseAdmin.seed('sync_log', [{ id, tenant_id: tenantId, table_name: table, row_id: rowId, op: 'UPDATE', row_data: {}, logged_at: loggedAt, origin: 'cloud' }]);
  return id;
}
const idsOf = (tenantId: string, table: string, rowId: string) =>
  fakeSupabaseAdmin.getTable('sync_log')
    .filter(r => r.tenant_id === tenantId && r.table_name === table && r.row_id === rowId)
    .map(r => r.id);

describe('réglages de la rétention', () => {
  it('garde 30 jours et un passage par jour par défaut', () => {
    expect(DEFAULT_RETENTION_DAYS).toBe(30);
    expect(retentionDays({} as NodeJS.ProcessEnv)).toBe(30);
    expect(retentionIntervalHours({} as NodeJS.ProcessEnv)).toBe(DEFAULT_INTERVAL_HOURS);
  });

  it('lit les variables, et retombe sur la valeur par défaut si elles sont invalides', () => {
    expect(retentionDays({ SYNC_LOG_RETENTION_DAYS: '7' } as unknown as NodeJS.ProcessEnv)).toBe(7);
    for (const bad of ['0', '-3', 'abc', '1.5', '']) {
      expect(retentionDays({ SYNC_LOG_RETENTION_DAYS: bad } as unknown as NodeJS.ProcessEnv)).toBe(30);
    }
    expect(retentionIntervalHours({ SYNC_LOG_RETENTION_INTERVAL_HOURS: '6' } as unknown as NodeJS.ProcessEnv)).toBe(6);
  });
});

describe('purgeSyncLog', () => {
  it('supprime les entrées de plus de 30 jours et garde les autres', async () => {
    const t = makeTenant();
    const vieille = log(t, 'projects', 'p-purge', daysAgo(31));
    const limite = log(t, 'projects', 'p-purge', daysAgo(29));
    const recente = log(t, 'projects', 'p-purge');

    const deleted = await purgeSyncLog(admin, 30);

    expect(deleted).toBeGreaterThanOrEqual(1);
    const restantes = idsOf(t, 'projects', 'p-purge');
    expect(restantes).not.toContain(vieille);
    expect(restantes).toEqual(expect.arrayContaining([limite, recente]));
  });

  it('refuse une durée invalide avant toute suppression', async () => {
    const t = makeTenant();
    const vieille = log(t, 'projects', 'p-invalide', daysAgo(400));
    await expect(purgeSyncLog(admin, 0)).rejects.toThrow();
    await expect(purgeSyncLog(admin, -5)).rejects.toThrow();
    expect(idsOf(t, 'projects', 'p-invalide')).toContain(vieille);
  });

  it('le job de démarrage purge avec la rétention par défaut, puis s\'arrête', async () => {
    const t = makeTenant();
    const vieille = log(t, 'projects', 'p-job', daysAgo(45));
    const arret = startSyncLogRetention(admin);
    await vi.waitFor(() => expect(idsOf(t, 'projects', 'p-job')).not.toContain(vieille));
    arret();
  });
});

describe('compactSyncLogRow', () => {
  it('ne garde que la dernière entrée de la ligne, sans toucher aux autres lignes, tables ni cabinets', async () => {
    const t = makeTenant();
    const autre = makeTenant();
    const a1 = log(t, 'dpgfs', 'dpgf-1');
    const a2 = log(t, 'dpgfs', 'dpgf-1');
    const a3 = log(t, 'dpgfs', 'dpgf-1');
    const autreLigne = log(t, 'dpgfs', 'dpgf-2');
    const autreTable = log(t, 'projects', 'dpgf-1');
    const autreCabinet = log(autre, 'dpgfs', 'dpgf-1');

    const deleted = await compactSyncLogRow(admin, t, 'dpgfs', 'dpgf-1');

    expect(deleted).toBe(2);
    expect(idsOf(t, 'dpgfs', 'dpgf-1')).toEqual([a3]);
    expect([a1, a2].some(id => idsOf(t, 'dpgfs', 'dpgf-1').includes(id))).toBe(false);
    expect(idsOf(t, 'dpgfs', 'dpgf-2')).toEqual([autreLigne]);
    expect(idsOf(t, 'projects', 'dpgf-1')).toEqual([autreTable]);
    expect(idsOf(autre, 'dpgfs', 'dpgf-1')).toEqual([autreCabinet]);
  });

  it('ne supprime rien quand la ligne n\'a qu\'une entrée ou aucune', async () => {
    const t = makeTenant();
    const seule = log(t, 'dpgfs', 'dpgf-seul');
    expect(await compactSyncLogRow(admin, t, 'dpgfs', 'dpgf-seul')).toBe(0);
    expect(await compactSyncLogRow(admin, t, 'dpgfs', 'inconnu')).toBe(0);
    expect(idsOf(t, 'dpgfs', 'dpgf-seul')).toEqual([seule]);
  });
});

describe('POST /api/projects/:id/dpgf/versions : compaction de sync_log', () => {
  const doc = (projectId: string) => ({
    id: `dpgf-${projectId}`, projectId, titre: 'DPGF', version: '1.0', dateCreation: '2026-01-01', statut: 'draft', totalHT: 0, TVA: 20, totalTTC: 0, lots: [],
  });
  function seedDpgf(tenantId: string, projectId: string) {
    fakeSupabaseAdmin.seed('dpgfs', [{ id: `dpgf-${projectId}`, tenant_id: tenantId, project_id: projectId, data: JSON.stringify(doc(projectId)), offres: [] }]);
  }

  it('vide l\'historique de la ligne dpgfs quand une version est figée', async () => {
    const t = makeTenant();
    const { token } = makeUser(t);
    seedDpgf(t, 'p-fige');
    log(t, 'dpgfs', 'dpgf-p-fige'); log(t, 'dpgfs', 'dpgf-p-fige');
    const derniere = log(t, 'dpgfs', 'dpgf-p-fige');

    const res = await request(app).post('/api/projects/p-fige/dpgf/versions').set(authHeader(token)).send({ label: 'Indice B' });

    expect(res.status).toBe(201);
    expect(idsOf(t, 'dpgfs', 'dpgf-p-fige')).toEqual([derniere]);
  });

  it('ne touche pas à sync_log pour un instantané automatique', async () => {
    const t = makeTenant();
    const { token } = makeUser(t);
    seedDpgf(t, 'p-auto-sync');
    const ids = [log(t, 'dpgfs', 'dpgf-p-auto-sync'), log(t, 'dpgfs', 'dpgf-p-auto-sync')];

    const res = await request(app).post('/api/projects/p-auto-sync/dpgf/versions').set(authHeader(token)).send({ auto: true, document: doc('p-auto-sync') });

    expect(res.status).toBe(201);
    expect(idsOf(t, 'dpgfs', 'dpgf-p-auto-sync')).toEqual(ids);
  });

  it('une compaction en échec ne fait pas perdre la version figée', async () => {
    const t = makeTenant();
    const { token } = makeUser(t);
    seedDpgf(t, 'p-echec');
    const spy = vi.spyOn(fakeSupabaseAdmin as any, 'rpc').mockRejectedValueOnce(new Error('base indisponible'));
    const silence = vi.spyOn(console, 'error').mockImplementation(() => {});

    const res = await request(app).post('/api/projects/p-echec/dpgf/versions').set(authHeader(token)).send({ label: 'Indice A' });

    expect(res.status).toBe(201);
    expect(fakeSupabaseAdmin.getTable('dpgf_versions').filter(v => v.project_id === 'p-echec' && v.label === 'Indice A')).toHaveLength(1);
    spy.mockRestore(); silence.mockRestore();
  });
});
