import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';

let app: Express;
beforeAll(async () => { app = await getTestApp(); });

let seq = 0;
function seedMission(tenantId: string, userId: string, agentId: string, overrides: Record<string, any> = {}) {
  seq += 1;
  const row = {
    id: `mission-pending-${seq}`, tenant_id: tenantId, created_by: userId,
    coordinator_agent_id: agentId, source_type: 'forwarded_email', source_ref: `ref-${seq}`,
    source_excerpt: 'Extrait', instruction: 'Examiner cet échange', status: 'review',
    task_proposal: { title: `Tâche ${seq}`, description: '', priority: 'high', due_date: '2026-12-20', evidence: 'preuve' },
    created_at: new Date(Date.UTC(2026, 11, 1, 8, seq)).toISOString(),
    ...overrides,
  };
  fakeSupabaseAdmin.seed('agent_missions', [row]);
  return row;
}

describe('GET /api/agent-missions/pending', () => {
  it('ne renvoie que les missions à valider de la personne, la plus récente d\'abord, avec le nom de l\'agent', async () => {
    const tenant = makeTenant({ agent_missions_enabled: true });
    const { userId, token } = makeUser(tenant, 'user');
    const other = makeUser(tenant, 'user');
    const agentId = `agent-${tenant}`;
    fakeSupabaseAdmin.seed('agents', [{ id: agentId, tenant_id: tenant, name: 'Sophie', role_title: 'Coordinatrice', is_active: true }]);

    const older = seedMission(tenant, userId, agentId);
    const newer = seedMission(tenant, userId, agentId);
    seedMission(tenant, userId, agentId, { status: 'failed' });
    seedMission(tenant, userId, agentId, { status: 'completed' });
    seedMission(tenant, other.userId, agentId);

    const response = await request(app).get('/api/agent-missions/pending').set(authHeader(token));
    expect(response.status).toBe(200);
    expect(response.body.review_count).toBe(2);
    expect(response.body.truncated).toBe(false);
    expect(response.body.items.map((i: any) => i.id)).toEqual([newer.id, older.id]);
    expect(response.body.items[0]).toMatchObject({
      agent_name: 'Sophie', task_title: newer.task_proposal.title, task_priority: 'high', task_due_date: '2026-12-20',
    });
  });

  it('n\'expose rien d\'un autre cabinet', async () => {
    const tenant = makeTenant({ agent_missions_enabled: true });
    const foreign = makeTenant({ agent_missions_enabled: true });
    const { token } = makeUser(tenant, 'user');
    const stranger = makeUser(foreign, 'user');
    fakeSupabaseAdmin.seed('agents', [{ id: `agent-${foreign}`, tenant_id: foreign, name: 'Externe', is_active: true }]);
    seedMission(foreign, stranger.userId, `agent-${foreign}`);

    const response = await request(app).get('/api/agent-missions/pending').set(authHeader(token));
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ review_count: 0, items: [] });
  });

  it('ne divulgue ni la source du courriel ni la citation', async () => {
    const tenant = makeTenant({ agent_missions_enabled: true });
    const { userId, token } = makeUser(tenant, 'user');
    fakeSupabaseAdmin.seed('agents', [{ id: `agent-${tenant}`, tenant_id: tenant, name: 'Sophie', is_active: true }]);
    seedMission(tenant, userId, `agent-${tenant}`, { source_excerpt: 'CONTENU CONFIDENTIEL DU COURRIEL' });

    const response = await request(app).get('/api/agent-missions/pending').set(authHeader(token));
    const text = JSON.stringify(response.body);
    expect(text).not.toContain('CONFIDENTIEL');
    expect(text).not.toContain('preuve');
  });

  it('exige une session', async () => {
    const response = await request(app).get('/api/agent-missions/pending');
    expect([401, 403]).toContain(response.status);
  });

  it('la liste des missions garde une proposition à valider même repoussée par 100 missions plus récentes', async () => {
    const tenant = makeTenant({ agent_missions_enabled: true });
    const { userId, token } = makeUser(tenant, 'user');
    const agentId = `agent-${tenant}`;
    fakeSupabaseAdmin.seed('agents', [{ id: agentId, tenant_id: tenant, name: 'Sophie', is_active: true }]);

    const old = seedMission(tenant, userId, agentId, { created_at: '2026-01-01T08:00:00.000Z' });
    for (let i = 0; i < 100; i += 1) {
      seedMission(tenant, userId, agentId, { status: 'completed', created_at: new Date(Date.UTC(2026, 10, 1, 8, i)).toISOString() });
    }

    const pending = await request(app).get('/api/agent-missions/pending').set(authHeader(token));
    expect(pending.body.review_count).toBe(1);

    const list = await request(app).get('/api/agent-missions').set(authHeader(token));
    expect(list.status).toBe(200);
    expect(list.body.missions.some((m: any) => m.id === old.id && m.status === 'review')).toBe(true);
    expect(list.body.missions).toHaveLength(101);
  });

  it('n\'est pas confondue avec l\'identifiant d\'une mission', async () => {
    const tenant = makeTenant({ agent_missions_enabled: true });
    const { token } = makeUser(tenant, 'user');
    const response = await request(app).get('/api/agent-missions/pending').set(authHeader(token));
    expect(response.status).toBe(200);
    expect(response.body).not.toHaveProperty('events');
  });
});
