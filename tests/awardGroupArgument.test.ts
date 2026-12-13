// Argumentaire IA d'une composition de groupement (server/routes/awardGroupArgument.ts) : plan Enterprise,
// aucun appel au modèle sans historique, crédit IA réservé puis réglé, isolation des cabinets.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const { generateContent } = vi.hoisted(() => ({ generateContent: vi.fn() }));
vi.mock('@google/genai', () => ({
  GoogleGenAI: class {
    models = { generateContent };
    constructor(public opts: any) {}
  },
}));

import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';
import { buildArgumentPrompt, argumentData } from '../server/awardGroupArgument';
import { proposeGroup } from '../server/awardGroupProposal';

const noticeText = readFileSync(join(__dirname, 'fixtures', 'avis-26-116815.txt'), 'utf8');
const withId = (idweb: string) => noticeText.replaceAll('26-116815', idweb);
const URL = '/api/award-notices/group-proposal/argument';

let app: Express;
beforeAll(async () => { process.env.GEMINI_API_KEY = 'gemini-test-key'; app = await getTestApp(); });
beforeEach(() => {
  generateContent.mockReset();
  generateContent.mockResolvedValue({ text: '  Synthèse : le bureau X est retenu dans 2 groupements lauréats.  ', usageMetadata: { promptTokenCount: 80, candidatesTokenCount: 120 } });
});
afterAll(() => { vi.restoreAllMocks(); });

async function enterpriseWithHistory(balance = 10000) {
  const tenantId = makeTenant({ plan: 'enterprise', ai_credit_balance_eur_cents: balance });
  const user = makeUser(tenantId);
  for (const id of ['26-930001', '26-930002']) {
    const res = await request(app).post('/api/award-notices/import').set(authHeader(user.token)).send({ text: withId(id) });
    expect(res.status).toBe(201);
  }
  return { tenantId, user };
}

describe('POST /api/award-notices/group-proposal/argument', () => {
  it('est réservé au plan Enterprise et n\'appelle pas le modèle', async () => {
    const { token } = makeUser(makeTenant({ plan: 'pro', ai_credit_balance_eur_cents: 10000 }));
    const res = await request(app).post(URL).set(authHeader(token)).send({});
    expect(res.status).toBe(403);
    expect(generateContent).not.toHaveBeenCalled();
  });

  it('sans historique de groupements : 400, aucun modèle, aucun débit', async () => {
    const tenantId = makeTenant({ plan: 'enterprise', ai_credit_balance_eur_cents: 10000 });
    const { token } = makeUser(tenantId);
    const res = await request(app).post(URL).set(authHeader(token)).send({});
    expect(res.status).toBe(400);
    expect(generateContent).not.toHaveBeenCalled();
    expect(fakeSupabaseAdmin.getTable('tenants').find((t: any) => t.id === tenantId)?.ai_credit_balance_eur_cents).toBe(10000);
  });

  it('rédige l\'argumentaire à partir du classement recalculé par le serveur', async () => {
    const { tenantId, user } = await enterpriseWithHistory();
    fakeSupabaseAdmin.seed('tenders', [{ id: 'tender-arg-1', tenant_id: tenantId, title: 'Pharmacie', client: 'HUS Etablissement support du GHT 10', description: 'Concours MOE' }]);
    const res = await request(app).post(URL).set(authHeader(user.token)).send({ tender_id: 'tender-arg-1', department: '67', noticesWithGroup: 999 });
    expect(res.status).toBe(200);
    expect(res.body.text).toBe('Synthèse : le bureau X est retenu dans 2 groupements lauréats.');
    expect(res.body.basis.noticesWithGroup).toBe(2);
    const prompt = JSON.stringify(generateContent.mock.calls[0][0]);
    expect(prompt).toContain('Acoustb');
    expect(prompt).toContain('Pharmacie');
    expect(prompt).not.toContain('999');
    expect(fakeSupabaseAdmin.getTable('tenants').find((t: any) => t.id === tenantId)?.ai_credit_balance_eur_cents).toBeLessThan(10000);
  });

  it('refuse avec 402 quand le crédit IA est épuisé, sans appeler le modèle', async () => {
    const { user } = await enterpriseWithHistory(0);
    const res = await request(app).post(URL).set(authHeader(user.token)).send({});
    expect(res.status).toBe(402);
    expect(res.body.code).toBe('NO_TOKENS');
    expect(generateContent).not.toHaveBeenCalled();
  });

  it('refuse l\'appel d\'offres d\'un autre cabinet', async () => {
    const { user } = await enterpriseWithHistory();
    fakeSupabaseAdmin.seed('tenders', [{ id: 'tender-arg-foreign', tenant_id: 'autre-cabinet', title: 'Secret', client: 'X' }]);
    const res = await request(app).post(URL).set(authHeader(user.token)).send({ tender_id: 'tender-arg-foreign' });
    expect(res.status).toBe(404);
    expect(generateContent).not.toHaveBeenCalled();
  });

  it('rembourse le crédit quand le modèle échoue', async () => {
    const { tenantId, user } = await enterpriseWithHistory();
    generateContent.mockRejectedValue(new Error('panne'));
    const res = await request(app).post(URL).set(authHeader(user.token)).send({});
    expect(res.status).toBe(500);
    expect(fakeSupabaseAdmin.getTable('tenants').find((t: any) => t.id === tenantId)?.ai_credit_balance_eur_cents).toBe(10000);
  });
});

describe('buildArgumentPrompt', () => {
  const proposal = proposeGroup({
    notices: [{ id: 'n1', notice_date: '2026-01-01', buyer_normalized: 'ville a', department: '67' }],
    members: [{ notice_id: 'n1', name: 'BET X', name_normalized: 'bet x', role: 'structure' }],
  }, { buyer: 'ville a', now: new Date('2026-06-01') });

  it('ne transmet que le classement : pas de contact, pas de rôle sans candidat', () => {
    const data = argumentData({ ...proposal, roles: proposal.roles.map(r => ({ ...r, candidates: r.candidates.map(c => ({ ...c, contact: { id: 'c1', name: 'Ana Roy' } })) })) }, { buyerName: 'Ville A' });
    expect(data.specialites).toHaveLength(1);
    expect(data.specialites[0].candidats[0]).toMatchObject({ nom: 'BET X', deja_dans_nos_contacts: true });
    expect(JSON.stringify(data)).not.toContain('Ana Roy');
  });

  it('interdit de parler de taux de réussite et de ne pas inventer', () => {
    const prompt = buildArgumentPrompt(proposal, { buyerName: 'Ville A' });
    expect(prompt).toContain('jamais un taux de réussite');
    expect(prompt).toContain("N'invente aucun nom");
    expect(prompt).toContain('BET X');
  });

  it('borne les textes libres transmis au modèle', () => {
    const data = argumentData(proposal, { tender: { title: 'x'.repeat(5000) } });
    expect(data.operation!.intitule.length).toBeLessThanOrEqual(600);
  });
});
