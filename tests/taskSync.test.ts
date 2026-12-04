// Tâches automatiques de l'onglet Tâches d'une affaire (server/taskSync.ts, routes de
// server/routes/tasks.ts, migration supabase/migrate_tasks_sources.sql).
import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';
import { taskSyncTarget } from '../server/taskSync';

let app: Express;
beforeAll(async () => { app = await getTestApp(); });

const autoTasks = (tenantId: string) => fakeSupabaseAdmin.getTable('tasks').filter(t => t.tenant_id === tenantId && t.source_key);

function seedProject() {
  const tenantId = makeTenant();
  const { token } = makeUser(tenantId);
  const projectId = `p-${tenantId}`;
  fakeSupabaseAdmin.seed('projects', [{ id: projectId, tenant_id: tenantId, name: 'SELIA' }]);
  fakeSupabaseAdmin.seed('observations', [
    { id: `o1-${projectId}`, tenant_id: tenantId, project_id: projectId, number: 1, texte: 'Transmettre le détail', statut: 'À faire', due_date: '2099-01-10', pour_agence: true },
  ]);
  fakeSupabaseAdmin.seed('reserves', [
    { id: `r1-${projectId}`, tenant_id: tenantId, project_id: projectId, title: 'Peinture', status: 'A faire', entreprises: '["DESIGN PEINTURE"]', due_date: '2099-02-01' },
    { id: `r2-${projectId}`, tenant_id: tenantId, project_id: projectId, title: 'Peinture 2', status: 'A faire', entreprises: '["DESIGN PEINTURE"]' },
  ]);
  return { tenantId, token, projectId };
}

describe('synchronisation des tâches automatiques', () => {
  it('crée les tâches depuis les sources, sans doublon au second passage', async () => {
    const { tenantId, token, projectId } = seedProject();
    const first = await request(app).post(`/api/projects/${projectId}/tasks/sync`).set(authHeader(token));
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ available: true, created: 2 });
    const tasks = autoTasks(tenantId);
    expect(tasks.map(t => t.source_type).sort()).toEqual(['observation', 'reserve_opr']);
    expect(tasks.find(t => t.source_type === 'reserve_opr')?.title).toBe('Suivre la levée des réserves OPR de DESIGN PEINTURE (2 restantes)');

    const second = await request(app).post(`/api/projects/${projectId}/tasks/sync`).set(authHeader(token));
    expect(second.body).toMatchObject({ created: 0 });
    expect(autoTasks(tenantId)).toHaveLength(2);
  });

  it('ferme la tâche quand l’observation est levée', async () => {
    const { tenantId, token, projectId } = seedProject();
    await request(app).post(`/api/projects/${projectId}/tasks/sync`).set(authHeader(token));
    const obs = fakeSupabaseAdmin.getTable('observations').find(o => o.id === `o1-${projectId}`)!;
    obs.statut = 'Levée';
    await request(app).post(`/api/projects/${projectId}/tasks/sync`).set(authHeader(token));
    expect(autoTasks(tenantId).find(t => t.source_type === 'observation')).toMatchObject({ status: 'done', progress: 100 });
  });

  it('masque une tâche automatique supprimée au lieu de l’effacer, et ne la recrée pas', async () => {
    const { tenantId, token, projectId } = seedProject();
    await request(app).post(`/api/projects/${projectId}/tasks/sync`).set(authHeader(token));
    const task = autoTasks(tenantId).find(t => t.source_type === 'observation')!;
    const del = await request(app).delete(`/api/tasks/${task.id}`).set(authHeader(token));
    expect(del.body).toMatchObject({ success: true, dismissed: true });
    expect(autoTasks(tenantId).find(t => t.id === task.id)?.dismissed_at).toBeTruthy();

    await request(app).post(`/api/projects/${projectId}/tasks/sync`).set(authHeader(token));
    expect(autoTasks(tenantId).filter(t => t.source_type === 'observation')).toHaveLength(1);

    const listed = await request(app).get(`/api/tasks?project_id=${projectId}`).set(authHeader(token));
    expect(listed.body.some((t: any) => t.id === task.id)).toBe(false);
  });

  it('écarte les tâches automatiques du Gantt global (exclude_auto)', async () => {
    const { token, projectId } = seedProject();
    await request(app).post(`/api/projects/${projectId}/tasks/sync`).set(authHeader(token));
    await request(app).post('/api/tasks').set(authHeader(token)).send({ project_id: projectId, title: 'Manuelle', start_date: '2026-12-01', end_date: '2026-12-02' });
    const all = await request(app).get(`/api/tasks?project_id=${projectId}`).set(authHeader(token));
    const manual = await request(app).get(`/api/tasks?project_id=${projectId}&exclude_auto=1`).set(authHeader(token));
    expect(all.body.length).toBe(3);
    expect(manual.body.map((t: any) => t.title)).toEqual(['Manuelle']);
  });

  it('refuse une affaire d’un autre cabinet', async () => {
    const { projectId } = seedProject();
    const other = makeUser(makeTenant());
    const res = await request(app).post(`/api/projects/${projectId}/tasks/sync`).set(authHeader(other.token));
    expect(res.status).toBe(404);
  });

  it('enregistre le destinataire « Agence » d’une observation', async () => {
    const { token, projectId } = seedProject();
    const res = await request(app).put(`/api/observations/o1-${projectId}`).set(authHeader(token)).send({ pour_agence: false });
    expect(res.status).toBe(200);
    expect(fakeSupabaseAdmin.getTable('observations').find(o => o.id === `o1-${projectId}`)?.pour_agence).toBe(false);
  });
});

describe('taskSyncTarget', () => {
  it('repère les écritures de sources', () => {
    expect(taskSyncTarget('PUT', '/projects/p1/planning-chantier')).toEqual({ type: 'projet', id: 'p1' });
    expect(taskSyncTarget('POST', '/projects/p1/visa-suivi/fiches')).toEqual({ type: 'projet', id: 'p1' });
    expect(taskSyncTarget('PUT', '/observations/o1')).toEqual({ type: 'ligne', table: 'observations', id: 'o1' });
    expect(taskSyncTarget('POST', '/gpa-reserves')).toEqual({ type: 'corps' });
    expect(taskSyncTarget('GET', '/projects/p1/observations')).toBeNull();
    expect(taskSyncTarget('PUT', '/projects/p1')).toBeNull();
    expect(taskSyncTarget('POST', '/projects/p1/tasks/sync')).toBeNull();
  });
});
