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
