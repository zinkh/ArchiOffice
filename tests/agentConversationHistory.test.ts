// Historique des échanges avec les agents : « Nouvelle discussion » archive au lieu de supprimer,
// les discussions se classent par affaire, restent privées à leur auteur et à son cabinet.
import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { FakeSupabaseAdmin } from './fakeSupabaseAdmin';
import { registerAgentRoutes } from '../packages/archioffice-agents/src/server/routes';
import { titleFromMessage, oneLine } from '../packages/archioffice-agents/src/server/conversationHistory';

function setup(userId = 'u1') {
  const db = new FakeSupabaseAdmin();
  const app = express(); app.use(express.json());
  app.use((req: any, _res, next) => { req.user = { id: userId }; next(); });
  registerAgentRoutes(app, db, async () => 't1', async () => ({ plan: 'enterprise', trial_ends_at: null, is_expired: false }));
  db.seed('agents', [{ id: 'a1', tenant_id: 't1', name: 'Sophie', role_title: 'Assistante' }]);
  db.seed('projects', [
    { id: 'p1', tenant_id: 't1', name: 'Ateliers Vallin', project_code: 'VAL' },
    { id: 'p2', tenant_id: 't2', name: 'Autre cabinet', project_code: 'XXX' },
  ]);
  db.seed('agent_conversations', [
    { id: 'cur', tenant_id: 't1', agent_id: 'a1', user_id: 'u1', title: 'En cours', message_count: 2, archived_at: null, project_id: null, updated_at: '2026-12-12T10:00:00Z' },
    { id: 'old', tenant_id: 't1', agent_id: 'a1', user_id: 'u1', title: 'Rendez-vous urbanisme', message_count: 4, archived_at: '2026-12-01T10:00:00Z', project_id: 'p1', last_message_preview: 'Brouillon prêt', updated_at: '2026-12-01T10:00:00Z' },
    { id: 'other', tenant_id: 't1', agent_id: 'a1', user_id: 'u2', title: "Celle d'un autre", message_count: 2, archived_at: '2026-12-02T10:00:00Z', updated_at: '2026-12-02T10:00:00Z' },
  ]);
  db.seed('agent_messages', [
    { id: 'm1', conversation_id: 'cur', tenant_id: 't1', role: 'user', content: 'Bonjour', created_at: '2026-12-12T10:00:00Z' },
    { id: 'm2', conversation_id: 'old', tenant_id: 't1', role: 'user', content: 'Écris à la mairie de Nancy', created_at: '2026-12-01T10:00:00Z' },
    { id: 'm3', conversation_id: 'old', tenant_id: 't1', role: 'assistant', content: 'Brouillon prêt', created_at: '2026-12-01T10:01:00Z' },
  ]);
  return { db, app };
}

describe('titre automatique', () => {
  it('coupe le premier message sur une seule ligne', () => {
    expect(titleFromMessage('  Bonjour\n\n   Sophie ')).toBe('Bonjour Sophie');
    expect(titleFromMessage('x'.repeat(200)).length).toBeLessThanOrEqual(80);
    expect(titleFromMessage('   ')).toBe('Discussion');
    expect(oneLine('a b', 10)).toBe('a b');
  });
});

describe('Nouvelle discussion', () => {
  it('archive la conversation courante au lieu de la supprimer', async () => {
    const { app, db } = setup();
    const res = await request(app).post('/api/agents/a1/conversation/new');
    expect(res.status).toBe(200);
    expect(res.body.archived_id).toBe('cur');
    const cur = db.getTable('agent_conversations').find(c => c.id === 'cur')!;
    expect(cur.archived_at).toBeTruthy();
    expect(db.getTable('agent_messages').some(m => m.conversation_id === 'cur')).toBe(true);
  });

  it("ne garde pas une conversation vide", async () => {
    const { app, db } = setup();
    Object.assign(db.getTable('agent_conversations').find(c => c.id === 'cur')!, { message_count: 0, title: null });
    db.getTable('agent_messages').splice(0, 1);
    const res = await request(app).post('/api/agents/a1/conversation/new');
    expect(res.body.archived_id).toBeNull();
    expect(db.getTable('agent_conversations').some(c => c.id === 'cur')).toBe(false);
  });

  // La première question n'est enregistrée qu'avec sa réponse : sans garde-fou, la discussion
  // serait supprimée pendant que l'agent travaille et la réponse serait perdue.
  it.each([
    ['titrée par sa première question', { title: 'Écris à la mairie' }, {}],
    ['annoncée active par le client', { title: null }, { active_ids: ['cur'] }],
  ])("garde une conversation sans message mais %s", async (_cas, row, body) => {
    const { app, db } = setup();
    Object.assign(db.getTable('agent_conversations').find(c => c.id === 'cur')!, { message_count: 0, ...row });
    db.getTable('agent_messages').splice(0, 1);
    const res = await request(app).post('/api/agents/a1/conversation/new').send(body);
    expect(res.body.archived_id).toBe('cur');
    expect(db.getTable('agent_conversations').some(c => c.id === 'cur')).toBe(true);
  });

  it("n'archive jamais la conversation d'un autre", async () => {
    const { app, db } = setup('u3');
    const res = await request(app).post('/api/agents/a1/conversation/new');
    expect(res.body.archived_id).toBeNull();
    expect(db.getTable('agent_conversations').find(c => c.id === 'other')!.archived_at).toBeTruthy(); // déjà archivée, inchangée
  });
});

describe('liste de l\'historique', () => {
  it('ne rend que les discussions de la personne, avec agent et affaire', async () => {
    const { app } = setup();
    const res = await request(app).get('/api/agent-conversations');
    expect(res.status).toBe(200);
    expect(res.body.map((r: any) => r.id).sort()).toEqual(['cur', 'old']);
    const old = res.body.find((r: any) => r.id === 'old');
    expect(old).toMatchObject({ agent_name: 'Sophie', project_id: 'p1', project_name: 'Ateliers Vallin', project_code: 'VAL', archived: true, message_count: 4 });
  });

  it('filtre par affaire, et « none » rend les échanges sans affaire', async () => {
    const { app } = setup();
    expect((await request(app).get('/api/agent-conversations?project_id=p1')).body.map((r: any) => r.id)).toEqual(['old']);
    expect((await request(app).get('/api/agent-conversations?project_id=none')).body.map((r: any) => r.id)).toEqual(['cur']);
  });

  it('cherche dans le titre et dans le texte des messages', async () => {
    const { app } = setup();
    expect((await request(app).get('/api/agent-conversations?q=urbanisme')).body.map((r: any) => r.id)).toEqual(['old']);
    expect((await request(app).get('/api/agent-conversations?q=mairie')).body.map((r: any) => r.id)).toEqual(['old']);
    expect((await request(app).get('/api/agent-conversations?q=introuvable')).body).toEqual([]);
  });
});

describe('longue discussion', () => {
  it('rend les derniers messages, question avant réponse quand les dates sont égales', async () => {
    const { app, db } = setup();
    db.getTable('agent_messages').splice(0, 3);
    db.seed('agent_messages', Array.from({ length: 60 }, (_, i) => ({
      id: `n${i}`, conversation_id: 'cur', tenant_id: 't1', role: i % 2 ? 'assistant' : 'user', content: `${i}`,
      created_at: new Date(Date.UTC(2026, 11, 12, 10, Math.floor(i / 2))).toISOString(),
    })));
    const res = await request(app).get('/api/agents/a1/conversation');
    expect(res.body.messages.map((m: any) => m.content)).toEqual(Array.from({ length: 50 }, (_, i) => `${i + 10}`));
  });
});

describe('lecture, classement, reprise, suppression', () => {
  it("lit l'échange complet, mais pas celui d'un autre", async () => {
    const { app } = setup();
    const ok = await request(app).get('/api/agent-conversations/old');
    expect(ok.body.messages.map((m: any) => m.id)).toEqual(['m2', 'm3']);
    expect((await request(app).get('/api/agent-conversations/other')).status).toBe(404);
  });

  it("classe dans une affaire du cabinet, refuse celle d'un autre cabinet, et retire le classement", async () => {
    const { app, db } = setup();
    expect((await request(app).patch('/api/agent-conversations/cur').send({ project_id: 'p1' })).status).toBe(200);
    expect(db.getTable('agent_conversations').find(c => c.id === 'cur')!.project_id).toBe('p1');
    expect((await request(app).patch('/api/agent-conversations/cur').send({ project_id: 'p2' })).status).toBe(400);
    expect(db.getTable('agent_conversations').find(c => c.id === 'cur')!.project_id).toBe('p1');
    expect((await request(app).patch('/api/agent-conversations/cur').send({ project_id: null })).status).toBe(200);
    expect(db.getTable('agent_conversations').find(c => c.id === 'cur')!.project_id).toBeNull();
    expect((await request(app).patch('/api/agent-conversations/other').send({ project_id: 'p1' })).status).toBe(404);
    expect((await request(app).patch('/api/agent-conversations/cur').send({})).status).toBe(400);
  });

  it('reprend une archive : la courante est archivée, la reprise devient courante', async () => {
    const { app, db } = setup();
    const res = await request(app).post('/api/agent-conversations/old/resume');
    expect(res.body).toMatchObject({ ok: true, agent_id: 'a1', conversation_id: 'old' });
    const rows = db.getTable('agent_conversations');
    expect(rows.find(c => c.id === 'old')!.archived_at).toBeNull();
    // Ouvrir une discussion n'est pas un échange : elle garde sa place dans la liste.
    expect(rows.find(c => c.id === 'old')!.updated_at).toBe('2026-12-01T10:00:00Z');
    expect(rows.find(c => c.id === 'cur')!.archived_at).toBeTruthy();
    expect((await request(app).post('/api/agent-conversations/other/resume')).status).toBe(404);
  });

  it('supprime définitivement UNE discussion et ses messages, jamais celle d\'un autre', async () => {
    const { app, db } = setup();
    await request(app).delete('/api/agent-conversations/old');
    expect(db.getTable('agent_conversations').some(c => c.id === 'old')).toBe(false);
    expect(db.getTable('agent_messages').some(m => m.conversation_id === 'old')).toBe(false);
    await request(app).delete('/api/agent-conversations/other');
    expect(db.getTable('agent_conversations').some(c => c.id === 'other')).toBe(true);
  });

  it("DELETE /api/agents/:id/conversation ne touche que la conversation courante", async () => {
    const { app, db } = setup();
    await request(app).delete('/api/agents/a1/conversation');
    expect(db.getTable('agent_messages').some(m => m.conversation_id === 'old')).toBe(true);
    expect(db.getTable('agent_messages').some(m => m.conversation_id === 'cur')).toBe(false);
  });
});
