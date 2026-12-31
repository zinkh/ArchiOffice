// La liste officielle des DTU est jointe au contexte du rédacteur, pour qu'il n'en invente pas.
import { expect, it, vi } from 'vitest';
import request from 'supertest';

const { chat } = vi.hoisted(() => ({ chat: vi.fn() }));
vi.mock('@zinkh/archioffice-ai/llm', async (orig) => ({ ...(await orig<any>()), resolveLlmProvider: () => ({ id: 'gemini', model: 'gemini-3-flash-preview', chat }), getTenantAiConfig: async () => ({}) }));
vi.mock('@zinkh/archioffice-ai', async (orig) => ({ ...(await orig<any>()), extractKnowledgeDocText: vi.fn(async () => 'PLAN RDC') }));
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';

it('plan du CCTP et rédaction d’un poste reçoivent la liste des DTU', async () => {
  const app = await getTestApp();
  const tenantId = makeTenant({ plan: 'enterprise', ai_credit_balance_eur_cents: 5000, agent_billing_mode: 'prepaid', ai_credit_last_refresh: new Date().toISOString() }), { token } = makeUser(tenantId, 'admin');
  const projectId = crypto.randomUUID(), docId = crypto.randomUUID();
  fakeSupabaseAdmin.seed('projects', [{ id: projectId, tenant_id: tenantId, name: 'Salle' }]);
  fakeSupabaseAdmin.seed('documents', [{ id: docId, tenant_id: tenantId, project_id: projectId, name: 'plan.pdf', file_url: 'x' }]);
  fakeSupabaseAdmin.seed('ref_dtu', [{ code: 'NF DTU 20.1', numero: '20.1', titre: 'Maçonnerie de petits éléments' }]);
  const usage = { inputTokens: 10, outputTokens: 5 };
  chat.mockResolvedValueOnce({ text: '{"lots":[{"titre":"Gros œuvre"}]}', toolCalls: [], usage });
  await request(app).post(`/api/projects/${projectId}/cctp/plan`).set(authHeader(token)).send({ document_ids: [docId] }).expect(200);
  expect(chat.mock.calls[0][0].cachePrefix).toContain('- NF DTU 20.1 : Maçonnerie de petits éléments');
  chat.mockResolvedValueOnce({ text: 'Texte.', toolCalls: [], usage });
  await request(app).post(`/api/projects/${projectId}/cctp/draft-poste`).set(authHeader(token)).send({ kind: 'article', titre: 'Mur' }).expect(200);
  expect(chat.mock.calls[1][0].messages[0].content).toContain('Ne cite AUCUN autre numéro de DTU');
});
