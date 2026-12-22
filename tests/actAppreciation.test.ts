// Rédaction assistée d'une appréciation (ACT, F6) : proposition seulement, facturée, jamais écrite.
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';

const { chat } = vi.hoisted(() => ({ chat: vi.fn() }));

vi.mock('@zinkh/archioffice-agents/server/llm', async (orig) => ({
  ...(await orig<any>()),
  resolveLlmProvider: () => ({ id: 'gemini', model: 'gemini-3-flash-preview', chat }),
  getTenantAiConfig: async () => ({}),
}));

import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';

let app: Express;
beforeAll(async () => { app = await getTestApp(); });
beforeEach(() => { chat.mockReset(); });

const reply = (text: string) => ({ text, toolCalls: [], usage: { inputTokens: 100, outputTokens: 50 } });
const demande = {
  entreprise: 'SARL Durand', lot: '05 Plâtrerie',
  critere: { nom: 'Organisation', points: 4, points_max: 5 },
  sous_criteres: [{ nom: 'Compréhension du site', memoire: 2, bonus: 1, total: 3, points_max: 3, mention_bonus: 'Bonus visite de site : +1 point.' }],
  observations: 'Planning détaillé, deux compagnons dédiés.',
};

function affaire(credit = 100000) {
  const tenantId = makeTenant({ plan: 'pro', agent_billing_mode: 'prepaid', ai_credit_balance_eur_cents: credit });
  const { token } = makeUser(tenantId);
  const projectId = `p-${Math.random().toString(36).slice(2)}`;
  fakeSupabaseAdmin.seed('projects', [{ id: projectId, tenant_id: tenantId, name: 'IUT de Longwy' }]);
  return { tenantId, token, projectId };
}

describe('POST /api/projects/:id/act-appreciation', () => {
  it('rend une proposition nettoyée et n\'écrit rien dans l\'affaire', async () => {
    const { token, projectId } = affaire();
    chat.mockResolvedValue(reply('```\nOrganisation claire \u2014 planning détaillé.\n```'));
    const avant = JSON.stringify(fakeSupabaseAdmin.getTable('projects'));
    const res = await request(app).post(`/api/projects/${projectId}/act-appreciation`).set(authHeader(token)).send(demande);
    expect(res.status).toBe(200);
    expect(res.body.proposition).toBe('Organisation claire  :  planning détaillé.');
    expect(res.body.genere_par_ia).toBe(true);
    expect(JSON.stringify(fakeSupabaseAdmin.getTable('projects'))).toBe(avant);
    // La consigne transmise au modèle porte les observations et le bonus comme élément extérieur au mémoire.
    const consigne = chat.mock.calls[0][0].messages[0].content as string;
    expect(consigne).toContain('Planning détaillé, deux compagnons dédiés.');
    expect(consigne).toContain('extérieur au mémoire');
  });

  it('refuse sans observations (400) sans appeler le modèle', async () => {
    const { token, projectId } = affaire();
    const res = await request(app).post(`/api/projects/${projectId}/act-appreciation`).set(authHeader(token)).send({ ...demande, observations: '' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('DEMANDE_INVALIDE');
    expect(chat).not.toHaveBeenCalled();
  });

  it('répond 404 pour l\'affaire d\'un autre cabinet, sans appeler le modèle', async () => {
    const a = affaire();
    const b = affaire();
    const res = await request(app).post(`/api/projects/${b.projectId}/act-appreciation`).set(authHeader(a.token)).send(demande);
    expect(res.status).toBe(404);
    expect(chat).not.toHaveBeenCalled();
  });

  it('répond 402 quand le crédit IA est épuisé, sans appeler le modèle', async () => {
    const { token, projectId } = affaire(0);
    const res = await request(app).post(`/api/projects/${projectId}/act-appreciation`).set(authHeader(token)).send(demande);
    expect(res.status).toBe(402);
    expect(res.body.code).toBe('NO_TOKENS');
    expect(chat).not.toHaveBeenCalled();
  });

  it('répond 500 sur échec du modèle, sans rien proposer', async () => {
    const { token, projectId } = affaire();
    chat.mockRejectedValue(new Error('panne fournisseur'));
    const res = await request(app).post(`/api/projects/${projectId}/act-appreciation`).set(authHeader(token)).send(demande);
    expect(res.status).toBe(500);
    expect(res.body.proposition).toBeUndefined();
  });

  it('répond 502 quand le modèle ne propose rien', async () => {
    const { token, projectId } = affaire();
    chat.mockResolvedValue(reply('   '));
    const res = await request(app).post(`/api/projects/${projectId}/act-appreciation`).set(authHeader(token)).send(demande);
    expect(res.status).toBe(502);
    expect(res.body.code).toBe('REPONSE_VIDE');
  });
});
