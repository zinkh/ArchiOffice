// Listings des titulaires d'un accord-cadre et journal des décisions ACT :
// server/routes/accordCadreListings.ts et server/routes/actJournal.ts
import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';

let app: Express;
beforeAll(async () => { app = await getTestApp(); });

const LIGNES = [
  ['Entreprise', 'SIRET', 'Lot', 'Secteur'],
  ['STAN', '123 456 789 01234', 'Lot 05', 'LN10'],
  ['ECO BAT', '', '7', 'LN20'],
];

function cabinet() {
  const tenantId = makeTenant();
  const { token } = makeUser(tenantId);
  return { tenantId, auth: authHeader(token) };
}

describe('Listings de titulaires', () => {
  it('l\'aperçu lit le fichier sans rien créer', async () => {
    const { auth, tenantId } = cabinet();
    const r = await request(app).post('/api/accord-cadre-listings/preview').set(auth).send({ lignes: LIGNES });
    expect(r.status).toBe(200);
    expect(r.body.titulaires).toHaveLength(2);
    expect(fakeSupabaseAdmin.getTable('accord_cadre_listings').filter((l: any) => l.tenant_id === tenantId)).toHaveLength(0);
  });

  it('refuse un corps sans lignes valides', async () => {
    const { auth } = cabinet();
    const r = await request(app).post('/api/accord-cadre-listings').set(auth).send({ nom: 'AC', lignes: 'x' });
    expect(r.status).toBe(400);
    expect(r.body.code).toBe('LIGNES_INVALIDES');
  });

  it('exige un nom et refuse un fichier sans titulaire lisible', async () => {
    const { auth } = cabinet();
    expect((await request(app).post('/api/accord-cadre-listings').set(auth).send({ lignes: LIGNES })).body.code).toBe('NOM_REQUIS');
    const vide = await request(app).post('/api/accord-cadre-listings').set(auth).send({ nom: 'AC', lignes: [['Entreprise', 'Lot']] });
    expect(vide.status).toBe(400);
    expect(vide.body.code).toBe('LISTING_VIDE');
  });

  it('crée un listing, ne double pas au second import et reste propre au cabinet', async () => {
    const a = cabinet();
    const b = cabinet();
    const cree = await request(app).post('/api/accord-cadre-listings').set(a.auth).send({ nom: 'AC TCE UL', lignes: LIGNES });
    expect(cree.status).toBe(201);
    expect(cree.body.importes).toBe(2);
    const id = cree.body.id;
    const rejeu = await request(app).post(`/api/accord-cadre-listings/${id}/titulaires`).set(a.auth).send({ lignes: LIGNES });
    expect(rejeu.body).toMatchObject({ importes: 0, doublons: 2 });
    const detail = await request(app).get(`/api/accord-cadre-listings/${id}`).set(a.auth);
    expect(detail.body.titulaires).toHaveLength(2);
    expect(detail.body.titulaires.some((t: any) => t.siret === '12345678901234')).toBe(true);
    // Autre cabinet : introuvable, liste vide, aucune écriture possible.
    expect((await request(app).get(`/api/accord-cadre-listings/${id}`).set(b.auth)).status).toBe(404);
    expect((await request(app).get('/api/accord-cadre-listings').set(b.auth)).body).toHaveLength(0);
    expect((await request(app).post(`/api/accord-cadre-listings/${id}/titulaires`).set(b.auth).send({ lignes: LIGNES })).status).toBe(404);
    expect((await request(app).delete(`/api/accord-cadre-listings/${id}`).set(b.auth)).status).toBe(404);
  });

  it('refuse de supprimer un listing utilisé par une consultation', async () => {
    const { auth, tenantId } = cabinet();
    const id = (await request(app).post('/api/accord-cadre-listings').set(auth).send({ nom: 'AC', lignes: LIGNES })).body.id;
    fakeSupabaseAdmin.seed('act_data', [{ id: crypto.randomUUID(), tenant_id: tenantId, project_id: 'p-listing', consultation: { accord_cadre_listing_id: id } }]);
    const r = await request(app).delete(`/api/accord-cadre-listings/${id}`).set(auth);
    expect(r.status).toBe(409);
    expect(r.body.code).toBe('LISTING_UTILISE');
  });

  it('supprime un listing inutilisé', async () => {
    const { auth } = cabinet();
    const id = (await request(app).post('/api/accord-cadre-listings').set(auth).send({ nom: 'AC', lignes: LIGNES })).body.id;
    expect((await request(app).delete(`/api/accord-cadre-listings/${id}`).set(auth)).status).toBe(200);
    expect((await request(app).get(`/api/accord-cadre-listings/${id}`).set(auth)).status).toBe(404);
  });
});

describe('Journal des décisions ACT', () => {
  let n = 0;
  function affaire() {
    const c = cabinet();
    const projectId = `jr-p${++n}`;
    fakeSupabaseAdmin.seed('projects', [{ id: projectId, tenant_id: c.tenantId, name: 'IUT Longwy', client: 'UL', status: 'Planning' }]);
    return { ...c, projectId, url: `/api/projects/${projectId}/act-journal` };
  }
  const decision = (extra: object = {}) => ({
    type: 'irregularite_levee', lot_id: '5', entreprise_id: 'e1', objet: 'Non titulaire du lot 5',
    motif: 'Titulaire confirmé par le maître d\'ouvrage le 12/12.', ...extra,
  });

  it('refuse un motif trop court et un type inconnu', async () => {
    const j = affaire();
    const court = await request(app).post(j.url).set(j.auth).send(decision({ motif: 'ok' }));
    expect(court.status).toBe(400);
    expect(court.body.code).toBe('MOTIF_REQUIS');
    const inconnu = await request(app).post(j.url).set(j.auth).send(decision({ type: 'autre_chose' }));
    expect(inconnu.status).toBe(400);
    expect(inconnu.body.code).toBe('TYPE_INCONNU');
  });

  it('pose l\'auteur et la date côté serveur, sans croire la requête', async () => {
    const j = affaire();
    const r = await request(app).post(j.url).set(j.auth).send(decision({ auteur_nom: 'Usurpateur', created_at: '2000-01-01T00:00:00Z' }));
    expect(r.status).toBe(201);
    expect(r.body.auteur_nom).not.toBe('Usurpateur');
    expect(String(r.body.created_at ?? '').startsWith('2000')).toBe(false);
    const liste = await request(app).get(j.url).set(j.auth);
    expect(liste.body).toHaveLength(1);
    expect(liste.body[0]).toMatchObject({ type: 'irregularite_levee', lot_id: '5', entreprise_id: 'e1' });
  });

  it('répond 404 pour l\'affaire d\'un autre cabinet', async () => {
    const j = affaire();
    const autre = cabinet();
    expect((await request(app).post(j.url).set(autre.auth).send(decision())).status).toBe(404);
    expect((await request(app).get(j.url).set(autre.auth)).status).toBe(404);
  });
});
