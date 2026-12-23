// Chat d'agent : chaque échange alimente l'historique (titre, compteur, aperçu) et se classe
// d'office dans l'affaire ouverte à l'écran, sans jamais écraser un classement déjà choisi.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';

const { generateContent } = vi.hoisted(() => ({ generateContent: vi.fn() }));
vi.mock('@google/genai', () => ({
  GoogleGenAI: class {
    models = { generateContent };
    constructor(public opts: any) {}
  },
}));

import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';

let app: Express;
const originalKey = process.env.GEMINI_API_KEY;

beforeEach(async () => {
  process.env.GEMINI_API_KEY = 'fake-key-for-test';
  generateContent.mockReset();
  app = await getTestApp();
});
afterEach(() => { process.env.GEMINI_API_KEY = originalKey; });

function seed() {
  const firstOfMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString();
  const tenantId = makeTenant({ plan: 'enterprise', agent_billing_mode: 'prepaid', ai_credit_balance_eur_cents: 100000, ai_credit_last_refresh: firstOfMonth });
  const { token } = makeUser(tenantId);
  fakeSupabaseAdmin.seed('agents', [{ id: 'agent-h', tenant_id: tenantId, name: 'Sophie', role_title: 'Assistante', action_scopes: [], is_active: true }]);
  fakeSupabaseAdmin.seed('projects', [
    { id: 'p-26002', tenant_id: tenantId, name: 'IUT DE METZ', project_code: '26002' },
    { id: 'p-26003', tenant_id: tenantId, name: 'Ateliers Vallin', project_code: '26003' },
  ]);
  return { tenantId, token };
}

const reply = (text: string) => generateContent.mockResolvedValueOnce({ text, functionCalls: [], usageMetadata: { promptTokenCount: 20, candidatesTokenCount: 10 } });
const conversations = (tenantId: string) => fakeSupabaseAdmin.getTable('agent_conversations').filter(c => c.tenant_id === tenantId);

describe('chat : historique et classement par affaire', () => {
  it("renseigne titre, compteur, aperçu et affaire ouverte à l'écran", async () => {
    const { tenantId, token } = seed();
    reply('Le brouillon est prêt.');
    const res = await request(app).post('/api/agents/agent-h/chat').set(authHeader(token)).send({ message: 'Écris à la mairie\nde Nancy', active_project_id: 'p-26002' });
    expect(res.status).toBe(200);
    const [conv] = conversations(tenantId);
    expect(conv).toMatchObject({ title: 'Écris à la mairie de Nancy', message_count: 2, last_message_preview: 'Le brouillon est prêt.', project_id: 'p-26002' });
  });

  it("ne remplace pas un classement existant quand une autre affaire est ouverte", async () => {
    const { tenantId, token } = seed();
    reply('Un'); reply('Deux');
    await request(app).post('/api/agents/agent-h/chat').set(authHeader(token)).send({ message: 'Premier', active_project_id: 'p-26002' });
    await request(app).post('/api/agents/agent-h/chat').set(authHeader(token)).send({ message: 'Second', active_project_id: 'p-26003' });
    const [conv] = conversations(tenantId);
    expect(conv).toMatchObject({ project_id: 'p-26002', message_count: 4, title: 'Premier' });
  });

  it("ne classe pas dans une affaire d'un autre cabinet", async () => {
    const { tenantId, token } = seed();
    fakeSupabaseAdmin.seed('projects', [{ id: 'p-ailleurs', tenant_id: 'autre-cabinet', name: 'Ailleurs' }]);
    reply('Ok');
    await request(app).post('/api/agents/agent-h/chat').set(authHeader(token)).send({ message: 'Bonjour', active_project_id: 'p-ailleurs' });
    expect(conversations(tenantId)[0].project_id ?? null).toBeNull();
  });
});

describe('plusieurs discussions en parallèle avec le même agent', () => {
  const ask = (token: string, body: object) => request(app).post('/api/agents/agent-h/chat').set(authHeader(token)).send(body);
  const texts = (id: string) => fakeSupabaseAdmin.getTable('agent_messages').filter(m => m.conversation_id === id).map(m => m.content);

  it("range la réponse dans la discussion d'origine, même si une autre a été ouverte pendant le travail de l'agent", async () => {
    const { tenantId, token } = seed();
    let answer!: (value: unknown) => void;
    generateContent.mockImplementationOnce(() => new Promise(resolve => { answer = resolve; }));
    const first = (await request(app).get('/api/agents/agent-h/conversation').set(authHeader(token))).body.conversation.id;
    const pending = ask(token, { message: 'Première demande', conversation_id: first }).then(r => r);
    await vi.waitFor(() => expect(generateContent).toHaveBeenCalledTimes(1));

    // Nouvelle discussion ouverte et servie pendant que la première attend.
    await request(app).post('/api/agents/agent-h/conversation/new').set(authHeader(token));
    const second = (await request(app).get('/api/agents/agent-h/conversation').set(authHeader(token))).body.conversation.id;
    expect(second).not.toBe(first);
    reply('Réponse deux');
    expect((await ask(token, { message: 'Seconde demande', conversation_id: second })).status).toBe(200);

    answer({ text: 'Réponse une', functionCalls: [], usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1 } });
    const res = await pending;
    expect(res.body).toMatchObject({ reply: 'Réponse une', conversation_id: first });
    expect(res.body.user_message_id).toBeTruthy();
    expect(res.body.assistant_message_id).toBeTruthy();
    expect(texts(first)).toEqual(['Première demande', 'Réponse une']);
    expect(texts(second)).toEqual(['Seconde demande', 'Réponse deux']);
    expect(conversations(tenantId).find(c => c.id === first)).toMatchObject({ title: 'Première demande', message_count: 2 });
  });

  it("refuse une discussion d'une autre personne ou d'un autre agent, sans appeler le modèle", async () => {
    const { tenantId, token } = seed();
    fakeSupabaseAdmin.seed('agent_conversations', [
      { id: 'conv-autre-personne', tenant_id: tenantId, agent_id: 'agent-h', user_id: 'quelqu-un', archived_at: null },
    ]);
    for (const conversation_id of ['conv-autre-personne', 'inconnue', 42]) {
      const res = await ask(token, { message: 'Bonjour', conversation_id });
      expect(res.status).toBe(404);
      expect(res.body.code).toBe('CONVERSATION_NOT_FOUND');
    }
    expect(generateContent).not.toHaveBeenCalled();
  });

  it("retire le titre provisoire quand aucune réponse n'a été enregistrée", async () => {
    const { tenantId, token } = seed();
    generateContent.mockRejectedValue(new Error('panne'));
    expect((await ask(token, { message: 'Bonjour' })).status).toBe(500);
    expect(conversations(tenantId)[0].title).toBeNull();
  });
});
