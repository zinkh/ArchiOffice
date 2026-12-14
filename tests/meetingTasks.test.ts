// Tâches décidées en réunion (notes en blocs) : intervenants proposés, attribution à une entreprise
// ou un cotraitant, document des notes enregistré (supabase/migrate_meeting_notes_tasks.sql).
import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';

let app: Express;
beforeAll(async () => { app = await getTestApp(); });

function seed() {
  const tenantId = makeTenant();
  const { token, userId } = makeUser(tenantId);
  const projectId = `p-${tenantId}`;
  const meetingId = `m-${tenantId}`;
  fakeSupabaseAdmin.seed('projects', [{ id: projectId, tenant_id: tenantId, name: 'ATELIER AUTOMOBILE' }]);
  fakeSupabaseAdmin.seed('meetings', [{ id: meetingId, tenant_id: tenantId, project_id: projectId, type: 'projet', title: 'Réunion ACT', date: '2026-12-14', notes: 'ancien' }]);
  fakeSupabaseAdmin.seed('contacts', [
    { id: `c-elec-${tenantId}`, tenant_id: tenantId, company_name: "Lorr'Elec" },
    { id: `c-bet-${tenantId}`, tenant_id: tenantId, first_name: 'Anne', last_name: 'Fluide' },
  ]);
  fakeSupabaseAdmin.seed('project_lots', [
    { id: `l8-${tenantId}`, tenant_id: tenantId, project_id: projectId, lot_number: '08', lot_title: 'Électricité', contact_id: `c-elec-${tenantId}` },
    { id: `l9-${tenantId}`, tenant_id: tenantId, project_id: projectId, lot_number: '09', lot_title: 'Courants faibles', contact_id: `c-elec-${tenantId}` },
  ]);
  fakeSupabaseAdmin.seed('project_cotraitants', [{ id: `ct-${tenantId}`, tenant_id: tenantId, project_id: projectId, specialty: 'BET fluides', contact_id: `c-bet-${tenantId}` }]);
  return { tenantId, token, userId, projectId, meetingId };
}

describe('tâches de réunion', () => {
  it('propose l’équipe, les entreprises des lots et les cotraitants du projet', async () => {
    const { token, meetingId, tenantId } = seed();
    const res = await request(app).get(`/api/meetings/${meetingId}/task-assignees`).set(authHeader(token));
    expect(res.status).toBe(200);
    expect(res.body.entreprises).toEqual([{ id: `c-elec-${tenantId}`, label: "Lorr'Elec", detail: 'Lot 08 Électricité, Lot 09 Courants faibles' }]);
    expect(res.body.cotraitants).toEqual([{ id: `c-bet-${tenantId}`, label: 'Anne Fluide', detail: 'BET fluides' }]);
    expect(Array.isArray(res.body.membres)).toBe(true);
  });

  it('refuse une réunion d’un autre cabinet', async () => {
    const { meetingId } = seed();
    const other = makeTenant();
    const { token } = makeUser(other);
    const res = await request(app).get(`/api/meetings/${meetingId}/task-assignees`).set(authHeader(token));
    expect(res.status).toBe(404);
  });

  it('crée une tâche du projet confiée à une entreprise et la retrouve par réunion', async () => {
    const { token, meetingId, projectId, tenantId } = seed();
    const created = await request(app).post('/api/tasks').set(authHeader(token)).send({
      project_id: projectId, meeting_id: meetingId, title: 'Renvoyer les cartes', start_date: '2026-12-14', end_date: '2027-01-22',
      due_date: '2027-01-22', assignee_kind: 'entreprise', assignee_contact_id: `c-elec-${tenantId}`, assignee_label: "Lorr'Elec",
    });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ project_id: projectId, meeting_id: meetingId, assignee_kind: 'entreprise', assignee_id: null, assignee_label: "Lorr'Elec" });

    const list = await request(app).get(`/api/tasks?meeting_id=${meetingId}`).set(authHeader(token));
    expect(list.body.map((t: any) => t.id)).toEqual([created.body.id]);

    // Le formulaire du Kanban renvoie assignee_id vide : l'entreprise reste.
    const kanban = await request(app).put(`/api/tasks/${created.body.id}`).set(authHeader(token)).send({ title: 'Renvoyer les cartes', assignee_id: null, status: 'done' });
    expect(kanban.body).toMatchObject({ status: 'done', assignee_kind: 'entreprise', assignee_contact_id: `c-elec-${tenantId}` });
  });

  it('refuse un contact ou une réunion d’un autre cabinet', async () => {
    const { token, projectId } = seed();
    const other = seed();
    const foreignContact = await request(app).post('/api/tasks').set(authHeader(token)).send({
      project_id: projectId, title: 'X', start_date: '2026-12-14', end_date: '2026-12-14',
      assignee_kind: 'cotraitant', assignee_contact_id: `c-bet-${other.tenantId}`,
    });
    expect(foreignContact.status).toBe(400);
    const foreignMeeting = await request(app).post('/api/tasks').set(authHeader(token)).send({
      project_id: projectId, title: 'X', start_date: '2026-12-14', end_date: '2026-12-14', meeting_id: other.meetingId,
    });
    expect(foreignMeeting.status).toBe(400);
  });

  it('enregistre le document des notes avec son texte brut, et refuse un document illisible', async () => {
    const { token, meetingId } = seed();
    const notes_doc = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Marchés' }] }] };
    const ok = await request(app).put(`/api/meetings/${meetingId}`).set(authHeader(token)).send({ title: 'Réunion ACT', date: '2026-12-14', notes: 'Marchés', notes_doc });
    expect(ok.status).toBe(200);
    expect(fakeSupabaseAdmin.getTable('meetings').find(m => m.id === meetingId)).toMatchObject({ notes: 'Marchés', notes_doc });

    const bad = await request(app).put(`/api/meetings/${meetingId}`).set(authHeader(token)).send({ title: 'Réunion ACT', date: '2026-12-14', notes: 'x', notes_doc: [1] });
    expect(bad.status).toBe(400);
  });
});
