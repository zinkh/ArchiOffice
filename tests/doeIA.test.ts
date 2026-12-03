// Atelier DOE : composition proposée et ouvrages exécutés extraits par l'IA. Le modèle et la lecture des
// fichiers sont simulés ; ce qui est vérifié : le garde « dossier visé », la validation humaine, la bibliothèque.
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';

const { chat, lire } = vi.hoisted(() => ({ chat: vi.fn(), lire: vi.fn() }));

vi.mock('@zinkh/archioffice-agents/server/llm', async (orig) => ({
  ...(await orig<any>()),
  resolveLlmProvider: () => ({ id: 'gemini', model: 'gemini-3-flash-preview', chat }),
  getTenantAiConfig: async () => ({}),
}));
vi.mock('../server/doe/lectureIA', async (orig) => ({ ...(await orig<any>()), lireParPages: lire }));

import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';

let app: Express;
beforeAll(async () => { app = await getTestApp(); });
beforeEach(() => {
  chat.mockReset(); lire.mockReset();
  lire.mockResolvedValue({ pages: ['Fiche technique chaudière Viessmann', 'Plan de la chaufferie'], ocr: false });
});

const reponse = (obj: unknown) => ({ text: JSON.stringify(obj), toolCalls: [], usage: { inputTokens: 100, outputTokens: 50 } });
let n = 0;

function cabinet(visa: 'favorable' | 'defavorable' | null = 'favorable', avisDoc = 'approved') {
  const tenantId = makeTenant({ plan: 'enterprise', ai_credit_balance_eur_cents: 5000, agent_billing_mode: 'prepaid', ai_credit_last_refresh: new Date().toISOString() });
  const { token } = makeUser(tenantId, 'admin');
  const projectId = `proj-ia-${++n}`;
  fakeSupabaseAdmin.seed('projects', [{ id: projectId, tenant_id: tenantId, name: 'Villa' }]);
  const docId = `doc-ia-${n}`;
  fakeSupabaseAdmin.seed('documents', [{
    id: docId, tenant_id: tenantId, project_id: projectId, name: 'Dossier technique.pdf', doc_type: 'DOE', file_url: 'x',
    contact_id: 'ent-1', contact_name: 'SARL Dupont', validation_status: avisDoc, uploaded_at: '2026-10-01T10:00:00Z',
  }]);
  if (visa) fakeSupabaseAdmin.seed('doe_visas', [{ id: `v${n}`, tenant_id: tenantId, project_id: projectId, entreprise_key: 'ent-1', avis: visa, issued_at: '2026-10-10T10:00:00Z' }]);
  return { tenantId, token, projectId, docId };
}

describe('composition proposée', () => {
  it('propose des pièces à analyser sans rien enregistrer', async () => {
    const c = cabinet();
    chat.mockResolvedValue(reponse({ composition: [
      { type: 'fiche', designation: 'Fiche chaudière', pages: '1', avis: 'approved' },
      { type: 'plan', designation: 'Plan chaufferie', pages: '2' },
    ] }));
    const res = await request(app).post(`/api/doe/documents/${c.docId}/composition/proposer`).set(authHeader(c.token)).send({});
    expect(res.status).toBe(200);
    expect(res.body.composition.map((x: any) => x.avis)).toEqual(['pending', 'pending']);
    expect(fakeSupabaseAdmin.getTable('documents').find((d: any) => d.id === c.docId)!.doe_composition).toBeUndefined();
  });
  it('refuse le document d\'un autre cabinet', async () => {
    const c = cabinet(); const autre = cabinet();
    const res = await request(app).post(`/api/doe/documents/${autre.docId}/composition/proposer`).set(authHeader(c.token)).send({});
    expect(res.status).toBe(404);
  });
});

describe('ouvrages exécutés', () => {
  const extraire = (c: any) => request(app).post(`/api/projects/${c.projectId}/doe/ouvrages/extraire`).set(authHeader(c.token)).send({ document_id: c.docId });
  const ouvrages = (c: any) => fakeSupabaseAdmin.getTable('doe_ouvrages').filter((o: any) => o.project_id === c.projectId);

  it("n'extrait rien tant que le dossier n'est pas visé", async () => {
    const c = cabinet(null);
    const res = await extraire(c);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('dossier_non_vise');
    expect(chat).not.toHaveBeenCalled();
  });

  it('propose les ouvrages, remplace les propositions précédentes et garde les ouvrages traités', async () => {
    const c = cabinet();
    chat.mockResolvedValue(reponse({ ouvrages: [{ designation: 'Chaudière gaz à condensation', unite: 'u', quantite: 1, marque: 'Viessmann', source_page: '1' }] }));
    expect((await extraire(c)).body.propose).toBe(1);
    expect((await extraire(c)).body.propose).toBe(1);
    expect(ouvrages(c)).toHaveLength(1);
    expect(ouvrages(c)[0]).toMatchObject({ statut: 'propose', entreprise_key: 'ent-1', marque: 'Viessmann' });
  });

  it('crée l\'article de bibliothèque à la validation, avec sa provenance, et pas avant', async () => {
    const c = cabinet();
    chat.mockResolvedValue(reponse({ ouvrages: [{ designation: 'Chaudière gaz à condensation', unite: 'u', caracteristiques: '24 kW' }] }));
    await extraire(c);
    expect(fakeSupabaseAdmin.getTable('articles_type').filter((a: any) => a.tenant_id === c.tenantId)).toHaveLength(0);
    const o = ouvrages(c)[0];
    const res = await request(app).post(`/api/doe/ouvrages/${o.id}/valider`).set(authHeader(c.token)).send({ mode: 'creer' });
    expect(res.status).toBe(200);
    const art = fakeSupabaseAdmin.getTable('articles_type').find((a: any) => a.id === res.body.article_id)!;
    expect(art).toMatchObject({ designation: 'Chaudière gaz à condensation', origine: 'import', source: `doe:${c.projectId}`, description: '24 kW' });
    expect(res.body.statut).toBe('valide');
  });

  it('lie à un article existant du cabinet seulement, et propose les articles proches', async () => {
    const c = cabinet(); const autre = cabinet();
    fakeSupabaseAdmin.seed('articles_type', [
      { id: `art-${c.docId}`, tenant_id: c.tenantId, designation: 'Chaudière gaz condensation 24 kW', unite: 'u' },
      { id: `art-${autre.docId}`, tenant_id: autre.tenantId, designation: 'Chaudière gaz' },
    ]);
    chat.mockResolvedValue(reponse({ ouvrages: [{ designation: 'Chaudière gaz à condensation' }] }));
    await extraire(c);
    const liste = await request(app).get(`/api/projects/${c.projectId}/doe/ouvrages`).set(authHeader(c.token));
    expect(liste.body.ouvrages[0].suggestions.map((s: any) => s.id)).toEqual([`art-${c.docId}`]);
    const o = ouvrages(c)[0];
    const refus = await request(app).post(`/api/doe/ouvrages/${o.id}/valider`).set(authHeader(c.token)).send({ mode: 'lier', article_id: `art-${autre.docId}` });
    expect(refus.status).toBe(400);
    const ok = await request(app).post(`/api/doe/ouvrages/${o.id}/valider`).set(authHeader(c.token)).send({ mode: 'lier', article_id: `art-${c.docId}` });
    expect(ok.body).toMatchObject({ statut: 'valide', article_id: `art-${c.docId}` });
  });

  it('rejette un ouvrage sans toucher à la bibliothèque', async () => {
    const c = cabinet();
    chat.mockResolvedValue(reponse({ ouvrages: [{ designation: 'Radiateur' }] }));
    await extraire(c);
    const o = ouvrages(c)[0];
    expect((await request(app).post(`/api/doe/ouvrages/${o.id}/rejeter`).set(authHeader(c.token)).send({})).status).toBe(200);
    const liste = await request(app).get(`/api/projects/${c.projectId}/doe/ouvrages`).set(authHeader(c.token));
    expect(liste.body.ouvrages).toHaveLength(0);
  });
});
