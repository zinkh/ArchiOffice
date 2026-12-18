import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';

const sendViaAccount = vi.fn(async () => ({ id: 'msg-1' }));
vi.mock('../server/mailSend', async (orig) => ({ ...(await orig<any>()), sendViaAccount }));

import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';

let app: Express;
beforeAll(async () => { app = await getTestApp(); });
afterEach(() => { vi.restoreAllMocks(); sendViaAccount.mockClear(); });

let seq = 0;
function seedMission(tenantId: string, userId: string, overrides: Record<string, any> = {}) {
  seq += 1;
  const row = {
    id: `mission-action-${seq}`, tenant_id: tenantId, created_by: userId,
    coordinator_agent_id: 'agent-1', source_type: 'forwarded_email', source_ref: `ref-${seq}`,
    source_excerpt: 'De : a@b.fr', instruction: 'Examiner', status: 'review', project_id: null, plan: {},
    task_proposal: { title: 'Contacter Khaldoun Sektaoui', description: '', priority: 'normal', due_date: null, evidence: 'preuve' },
    created_at: new Date().toISOString(),
    ...overrides,
  };
  fakeSupabaseAdmin.seed('agent_missions', [row]);
  return row;
}

describe('PATCH /api/agent-missions/:id', () => {
  it('corrige la tâche, l\'attribue à un membre et rattache l\'affaire', async () => {
    const tenant = makeTenant({ agent_missions_enabled: true });
    const { userId, token } = makeUser(tenant);
    const colleague = makeUser(tenant);
    fakeSupabaseAdmin.seed('projects', [{ id: `proj-${tenant}`, tenant_id: tenant, name: 'Maison Martin', project_code: '2412' }]);
    const mission = seedMission(tenant, userId);

    const res = await request(app).patch('/api/agent-missions/' + mission.id).set(authHeader(token)).send({
      task: { title: 'Répondre à l\'entreprise', assignee_id: colleague.userId, priority: 'high' },
      dossier: { type: 'project', id: `proj-${tenant}` },
    });
    expect(res.status).toBe(200);
    expect(res.body.mission.task_proposal).toMatchObject({ title: 'Répondre à l\'entreprise', assignee_id: colleague.userId, priority: 'high' });
    expect(res.body.mission.plan.dossier).toEqual({ type: 'project', id: `proj-${tenant}`, label: '2412 Maison Martin' });
    expect(res.body.mission.project_id).toBe(`proj-${tenant}`);
    const events = fakeSupabaseAdmin.getTable('agent_mission_events').filter((e: any) => e.mission_id === mission.id);
    expect(events.some((e: any) => e.kind === 'edited')).toBe(true);
  });

  it('refuse une personne, un dossier ou un document d\'un autre cabinet', async () => {
    const tenant = makeTenant({ agent_missions_enabled: true });
    const foreign = makeTenant();
    const { userId, token } = makeUser(tenant);
    const stranger = makeUser(foreign);
    fakeSupabaseAdmin.seed('projects', [{ id: `proj-${foreign}`, tenant_id: foreign, name: 'Autre' }]);
    fakeSupabaseAdmin.seed('documents', [{ id: `doc-${foreign}`, tenant_id: foreign, name: 'secret.pdf', resource_type: 'projects' }]);
    const mission = seedMission(tenant, userId);
    const url = '/api/agent-missions/' + mission.id;

    expect((await request(app).patch(url).set(authHeader(token)).send({ task: { assignee_id: stranger.userId } })).status).toBe(400);
    expect((await request(app).patch(url).set(authHeader(token)).send({ dossier: { type: 'project', id: `proj-${foreign}` } })).status).toBe(400);
    expect((await request(app).patch(url).set(authHeader(token)).send({
      action: { kind: 'reply_email', to: 'x@y.fr', subject: 's', body: 'b', document_ids: [`doc-${foreign}`] },
    })).status).toBe(400);
  });

  it('ne corrige pas une mission déjà traitée ni celle d\'une autre personne', async () => {
    const tenant = makeTenant({ agent_missions_enabled: true });
    const { userId, token } = makeUser(tenant);
    const other = makeUser(tenant);
    const done = seedMission(tenant, userId, { status: 'completed' });
    const notMine = seedMission(tenant, other.userId);
    expect((await request(app).patch('/api/agent-missions/' + done.id).set(authHeader(token)).send({ task: { title: 'x' } })).status).toBe(409);
    expect((await request(app).patch('/api/agent-missions/' + notMine.id).set(authHeader(token)).send({ task: { title: 'x' } })).status).toBe(404);
  });
});

describe('POST /api/agent-missions/:id/execute', () => {
  function stubTasks() {
    const realFetch = globalThis.fetch;
    return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: any, init?: any) => {
      const url = String(input);
      if (url.endsWith('/api/tasks')) {
        const body = JSON.parse(init.body);
        fakeSupabaseAdmin.seed('tasks', [{ ...body, tenant_id: init.headers['X-Tenant-Id'] }]);
        return new Response(JSON.stringify(body), { status: 201, headers: { 'Content-Type': 'application/json' } });
      }
      return realFetch(input, init);
    });
  }

  it('envoie le mail depuis la boîte de la personne une seule fois puis clôt la tâche', async () => {
    const tenant = makeTenant({ agent_missions_enabled: true });
    const { userId, token } = makeUser(tenant);
    fakeSupabaseAdmin.seed('email_connections', [{
      id: `conn-${tenant}`, tenant_id: tenant, user_id: userId, provider: 'google', external_account_email: 'moi@cabinet.fr', is_default: true,
    }]);
    const mission = seedMission(tenant, userId, {
      plan: { action: { kind: 'reply_email', to: 'jean@entreprise.fr', subject: 'CCTP', body: 'Ci-joint.', documents: [] } },
    });
    const fetchSpy = stubTasks();

    const res = await request(app).post(`/api/agent-missions/${mission.id}/execute`).set(authHeader(token));
    expect(res.status).toBe(200);
    expect(sendViaAccount).toHaveBeenCalledTimes(1);
    expect((sendViaAccount.mock.calls[0] as any[])[2]).toMatchObject({ to: 'jean@entreprise.fr', subject: 'CCTP' });
    expect(res.body.mission.status).toBe('completed');
    const taskCall = fetchSpy.mock.calls.find(c => String(c[0]).endsWith('/api/tasks'))!;
    expect(JSON.parse((taskCall[1] as any).body)).toMatchObject({ status: 'done', progress: 100 });

    const again = await request(app).post(`/api/agent-missions/${mission.id}/execute`).set(authHeader(token));
    expect(again.status).toBe(409);
    expect(sendViaAccount).toHaveBeenCalledTimes(1);
  });

  it('ajoute la signature du cabinet au mail et apprend que l\'expéditeur compte', async () => {
    const tenant = makeTenant({ agent_missions_enabled: true });
    const { userId, token } = makeUser(tenant);
    fakeSupabaseAdmin.seed('settings', [{ tenant_id: tenant, agency_name: 'Atelier AAZS', architect_name: 'Khaldoun Sektaoui', phone: '06 00 00 00 00' }]);
    fakeSupabaseAdmin.seed('email_connections', [{
      id: `conn-${tenant}`, tenant_id: tenant, user_id: userId, provider: 'google', external_account_email: 'moi@cabinet.fr', is_default: true,
    }]);
    const mission = seedMission(tenant, userId, {
      source_ref: `review:moi@cabinet.fr:sig-${tenant}`,
      source_excerpt: 'Boîte du cabinet : moi@cabinet.fr\nDe : Jean <jean@entreprise.fr>\nObjet : CCTP',
      plan: { action: { kind: 'reply_email', to: 'jean@entreprise.fr', subject: 'CCTP', body: 'Bonjour,\n\nCi-joint.\n\nCordialement,', documents: [] } },
    });
    stubTasks();

    const res = await request(app).post(`/api/agent-missions/${mission.id}/execute`).set(authHeader(token));
    expect(res.status).toBe(200);
    const sent = (sendViaAccount.mock.calls[0] as any[])[2];
    expect(sent.text).toBe('Bonjour,\n\nCi-joint.\n\nCordialement,\n\nKhaldoun Sektaoui\nAtelier AAZS\nTél : 06 00 00 00 00');
    const learned = fakeSupabaseAdmin.getTable('mail_sender_importance').find((r: any) => r.tenant_id === tenant);
    expect(learned).toMatchObject({ sender: 'jean@entreprise.fr', answered: 1 });
  });

  it('refuse sans destinataire et ne garde rien en cours si aucune boîte n\'est connectée', async () => {
    const tenant = makeTenant({ agent_missions_enabled: true });
    const { userId, token } = makeUser(tenant);
    const noTo = seedMission(tenant, userId, { plan: { action: { kind: 'reply_email', to: null, subject: 's', body: 'b', documents: [] } } });
    expect((await request(app).post(`/api/agent-missions/${noTo.id}/execute`).set(authHeader(token))).status).toBe(400);

    const noBox = seedMission(tenant, userId, { plan: { action: { kind: 'reply_email', to: 'a@b.fr', subject: 's', body: 'b', documents: [] } } });
    const res = await request(app).post(`/api/agent-missions/${noBox.id}/execute`).set(authHeader(token));
    expect(res.status).toBe(502);
    expect(sendViaAccount).not.toHaveBeenCalled();
    const row = fakeSupabaseAdmin.getTable('agent_missions').find((m: any) => m.id === noBox.id);
    expect(row?.status).toBe('review');
  });
});

describe('pièces jointes du mail d\'une mission', () => {
  it('liste les documents d\'une affaire rattachés par project_id comme par resource_id', async () => {
    const tenant = makeTenant({ agent_missions_enabled: true });
    const { token } = makeUser(tenant);
    const projectId = `proj-docs-${tenant}`;
    fakeSupabaseAdmin.seed('projects', [{ id: projectId, tenant_id: tenant, name: 'GOGI', project_code: '2607' }]);
    fakeSupabaseAdmin.seed('documents', [
      { id: `d1-${tenant}`, tenant_id: tenant, name: 'CCTP.pdf', project_id: projectId, resource_type: 'projects', resource_id: projectId, uploaded_at: '2026-12-01' },
      { id: `d2-${tenant}`, tenant_id: tenant, name: 'Notice sécurité.pdf', project_id: null, resource_type: 'projects', resource_id: projectId, uploaded_at: '2026-12-02' },
      { id: `d3-${tenant}`, tenant_id: tenant, name: 'Agent.pdf', project_id: projectId, resource_type: 'agents', resource_id: 'a', uploaded_at: '2026-12-03' },
    ]);
    const res = await request(app).get(`/api/agent-missions/dossier-documents?type=project&id=${projectId}`).set(authHeader(token));
    expect(res.status).toBe(200);
    expect(res.body.documents.map((d: any) => d.name)).toEqual(['Notice sécurité.pdf', 'CCTP.pdf']);
  });

  it('cherche un document du cabinet par son nom, sans ceux des agents ni d\'un autre cabinet', async () => {
    const tenant = makeTenant({ agent_missions_enabled: true });
    const other = makeTenant({ agent_missions_enabled: true });
    const { token } = makeUser(tenant);
    fakeSupabaseAdmin.seed('documents', [
      { id: `s1-${tenant}`, tenant_id: tenant, name: 'Plan EXE cuisine.pdf', resource_type: 'agency_library', resource_id: tenant, uploaded_at: '2026-12-01' },
      { id: `s2-${tenant}`, tenant_id: tenant, name: 'Plan EXE agent.pdf', resource_type: 'agents', resource_id: 'a', uploaded_at: '2026-12-01' },
      { id: `s3-${other}`, tenant_id: other, name: 'Plan EXE voisin.pdf', resource_type: 'projects', resource_id: 'p', uploaded_at: '2026-12-01' },
    ]);
    const res = await request(app).get('/api/agent-missions/document-search?q=plan%20exe').set(authHeader(token));
    expect(res.status).toBe(200);
    expect(res.body.documents).toEqual([{ id: `s1-${tenant}`, name: 'Plan EXE cuisine.pdf', version: null, origin: 'Bibliothèque du cabinet' }]);
    expect((await request(app).get('/api/agent-missions/document-search?q=p').set(authHeader(token))).body.documents).toEqual([]);
  });

  it('rend la signature d\'envoi avec les choix de correction', async () => {
    const tenant = makeTenant({ agent_missions_enabled: true });
    const { token } = makeUser(tenant);
    fakeSupabaseAdmin.seed('settings', [{ tenant_id: tenant, agency_name: 'Atelier AAZS', architect_name: 'K. Sektaoui' }]);
    const res = await request(app).get('/api/agent-missions/options').set(authHeader(token));
    expect(res.body.signature).toBe('K. Sektaoui\nAtelier AAZS');
  });
});
