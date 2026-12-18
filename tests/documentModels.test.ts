// Modèles de documents (Paramètres > Modèles) : routes /api/document_models et choix du modèle d'une facture.
import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';
import { CONDITIONS_PAR_DEFAUT } from '../src/lib/documentModels';

let app: Express;

beforeAll(async () => {
  app = await getTestApp();
});

const creer = (token: string, corps: Record<string, unknown>) =>
  request(app).post('/api/document_models').set(authHeader(token)).send(corps);

describe('/api/document_models', () => {
  it('crée un modèle normalisé et le relit', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    const res = await creer(token, {
      type: 'facture', base: 'moderne', nom: '  Ma facture  ',
      config: { titre: "Note d'honoraires", couleurAccent: 'rouge', conditions: '', inconnu: 1 },
    });
    expect(res.status).toBe(201);
    expect(res.body.nom).toBe('Ma facture');
    expect(res.body.config.titre).toBe("Note d'honoraires");
    expect(res.body.config.couleurAccent).toBeNull();
    expect(res.body.config.conditions).toBe(CONDITIONS_PAR_DEFAUT);
    expect(res.body.config.inconnu).toBeUndefined();

    const ligne = fakeSupabaseAdmin.getTable('document_models').find(r => r.id === res.body.id);
    expect(ligne?.tenant_id).toBe(tenantId);

    const liste = await request(app).get('/api/document_models?type=facture').set(authHeader(token));
    expect(liste.status).toBe(200);
    expect(liste.body.map((m: any) => m.id)).toEqual([res.body.id]);
  });

  it('refuse un type inconnu ou un nom vide', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    expect((await creer(token, { type: 'devis', nom: 'X' })).status).toBe(400);
    expect((await creer(token, { type: 'facture', nom: '   ' })).status).toBe(400);
  });

  it("réserve l'écriture aux administrateurs, la lecture à tous", async () => {
    const tenantId = makeTenant();
    const { token: admin } = makeUser(tenantId, 'admin');
    const { token: membre } = makeUser(tenantId, 'user');
    expect((await creer(membre, { type: 'facture', nom: 'X' })).status).toBe(403);
    await creer(admin, { type: 'facture', nom: 'Visible' });
    const liste = await request(app).get('/api/document_models').set(authHeader(membre));
    expect(liste.status).toBe(200);
    expect(liste.body).toHaveLength(1);
  });

  it("n'expose ni ne modifie le modèle d'un autre cabinet", async () => {
    const autre = makeTenant();
    const { token: adminAutre } = makeUser(autre, 'admin');
    const etranger = (await creer(adminAutre, { type: 'facture', nom: 'Secret' })).body;

    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    expect((await request(app).get('/api/document_models').set(authHeader(token))).body).toEqual([]);
    expect((await request(app).put(`/api/document_models/${etranger.id}`).set(authHeader(token)).send({ revision: 1, nom: 'Pris' })).status).toBe(404);
    expect((await request(app).delete(`/api/document_models/${etranger.id}`).set(authHeader(token))).status).toBe(404);
    expect((await request(app).put('/api/document_models/defaut/facture').set(authHeader(token)).send({ id: etranger.id })).status).toBe(404);
    expect(fakeSupabaseAdmin.getTable('document_models').find(r => r.id === etranger.id)?.nom).toBe('Secret');
  });

  it('refuse une modification partie d’une révision périmée (409 DOC_STALE)', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    const m = (await creer(token, { type: 'facture', nom: 'Rev' })).body;

    const ok = await request(app).put(`/api/document_models/${m.id}`).set(authHeader(token))
      .send({ revision: 1, config: { ...m.config, titre: 'Facture de solde' } });
    expect(ok.status).toBe(200);
    expect(ok.body.revision).toBe(2);
    expect(ok.body.config.titre).toBe('Facture de solde');

    const perime = await request(app).put(`/api/document_models/${m.id}`).set(authHeader(token))
      .send({ revision: 1, config: { ...m.config, titre: 'Écrasement' } });
    expect(perime.status).toBe(409);
    expect(perime.body.code).toBe('DOC_STALE');
    expect(perime.body.current.config.titre).toBe('Facture de solde');

    expect((await request(app).put(`/api/document_models/${m.id}`).set(authHeader(token)).send({ nom: 'Sans révision' })).status).toBe(400);
  });

  it('ne garde qu’un modèle par défaut par type, et null rétablit le standard', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    const a = (await creer(token, { type: 'facture', nom: 'A' })).body;
    const b = (await creer(token, { type: 'facture', nom: 'B' })).body;

    await request(app).put('/api/document_models/defaut/facture').set(authHeader(token)).send({ id: a.id }).expect(200);
    await request(app).put('/api/document_models/defaut/facture').set(authHeader(token)).send({ id: b.id }).expect(200);
    const defauts = () => fakeSupabaseAdmin.getTable('document_models').filter(r => r.tenant_id === tenantId && r.est_defaut).map(r => r.id);
    expect(defauts()).toEqual([b.id]);

    await request(app).put('/api/document_models/defaut/facture').set(authHeader(token)).send({ id: null }).expect(200);
    expect(defauts()).toEqual([]);
  });

  it('duplique puis supprime un modèle', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    const a = (await creer(token, { type: 'facture', nom: 'Original', config: { notes: 'Merci' } })).body;
    const copie = await request(app).post(`/api/document_models/${a.id}/duplicate`).set(authHeader(token));
    expect(copie.status).toBe(201);
    expect(copie.body.nom).toBe('Original (copie)');
    expect(copie.body.config.notes).toBe('Merci');
    expect(copie.body.est_defaut).toBe(false);

    await request(app).delete(`/api/document_models/${a.id}`).set(authHeader(token)).expect(200);
    const restants = fakeSupabaseAdmin.getTable('document_models').filter(r => r.tenant_id === tenantId).map(r => r.id);
    expect(restants).toEqual([copie.body.id]);
  });
});

describe("Modèle d'une facture (invoices.document_model_id)", () => {
  const facture = (tenantId: string, status = 'Draft', document_model_id: string | null = null) => {
    const id = crypto.randomUUID();
    fakeSupabaseAdmin.seed('invoices', [{ id, tenant_id: tenantId, status, invoice_number: `F-${id.slice(0, 6)}`, amount: 100, document_model_id }]);
    return id;
  };

  it('retient le modèle choisi sur une facture brouillon', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    const m = (await creer(token, { type: 'facture', nom: 'M' })).body;
    const id = facture(tenantId);
    const res = await request(app).put(`/api/invoices/${id}`).set(authHeader(token)).send({ document_model_id: m.id });
    expect(res.status).toBe(200);
    expect(fakeSupabaseAdmin.getTable('invoices').find(r => r.id === id)?.document_model_id).toBe(m.id);
  });

  it("refuse le modèle d'un autre cabinet", async () => {
    const autre = makeTenant();
    const { token: adminAutre } = makeUser(autre, 'admin');
    const etranger = (await creer(adminAutre, { type: 'facture', nom: 'E' })).body;
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    const id = facture(tenantId);
    const res = await request(app).put(`/api/invoices/${id}`).set(authHeader(token)).send({ document_model_id: etranger.id });
    expect(res.status).toBe(400);
    expect(fakeSupabaseAdmin.getTable('invoices').find(r => r.id === id)?.document_model_id ?? null).toBeNull();
  });

  it('fige le modèle une fois la facture envoyée, sans rien écrire', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    const m1 = (await creer(token, { type: 'facture', nom: 'M1' })).body;
    const m2 = (await creer(token, { type: 'facture', nom: 'M2' })).body;
    const id = facture(tenantId, 'Sent', m1.id);
    const refus = await request(app).put(`/api/invoices/${id}`).set(authHeader(token)).send({ document_model_id: m2.id, status: 'Paid' });
    expect(refus.status).toBe(409);
    const ligne = fakeSupabaseAdmin.getTable('invoices').find(r => r.id === id);
    expect(ligne?.document_model_id).toBe(m1.id);
    expect(ligne?.status).toBe('Sent');
    // Renvoyer le même modèle (l'éditeur envoie toute la facture) reste permis.
    expect((await request(app).put(`/api/invoices/${id}`).set(authHeader(token)).send({ document_model_id: m1.id, status: 'Paid' })).status).toBe(200);
  });
});
