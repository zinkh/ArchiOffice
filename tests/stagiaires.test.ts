// /api/stagiaires : rôles, contact obligatoire et du cabinet, tuteur de l'équipe, validation des
// dates et des montants, coordonnées relues du contact, minimum légal calculé côté serveur,
// isolation entre cabinets. Données fictives.
import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';

let app: Express;
beforeAll(async () => { app = await getTestApp(); });

function seed() {
  const tenantId = makeTenant();
  const admin = makeUser(tenantId, 'admin');
  const contactId = `${tenantId}-lea`;
  fakeSupabaseAdmin.seed('contacts', [
    { id: contactId, tenant_id: tenantId, first_name: 'Léa', last_name: 'Martin', email_work: 'lea@example.fr', phone_mobile: '0600000000' },
  ]);
  return { tenantId, admin, contactId };
}

const stage = (contact_id: string, extra: object = {}) => ({
  contact_id, date_debut: '2026-03-02', date_fin: '2026-05-29', heures_par_semaine: 35, ...extra,
});

describe('/api/stagiaires', () => {
  it('refuse un rôle qui n\'est ni administrateur ni manager', async () => {
    const { tenantId, contactId } = seed();
    const pm = makeUser(tenantId, 'pm');
    expect((await request(app).get('/api/stagiaires').set(authHeader(pm.token))).status).toBe(403);
    expect((await request(app).post('/api/stagiaires').set(authHeader(pm.token)).send(stage(contactId))).status).toBe(403);
  });

  it('ouvre les stagiaires au profil administratif et au manager, pas au chef de projet ni au collaborateur', async () => {
    const { tenantId, contactId } = seed();
    const administratif = makeUser(tenantId, 'administratif');
    const manager = makeUser(tenantId, 'manager');
    const user = makeUser(tenantId, 'user');
    expect((await request(app).post('/api/stagiaires').set(authHeader(administratif.token)).send(stage(contactId))).status).toBe(201);
    expect((await request(app).post('/api/stagiaires').set(authHeader(manager.token)).send(stage(contactId))).status).toBe(201);
    expect((await request(app).get('/api/stagiaires').set(authHeader(administratif.token))).status).toBe(200);
    expect((await request(app).get('/api/stagiaires').set(authHeader(user.token))).status).toBe(403);
  });

  it('crée une fiche : coordonnées relues du contact, minimum légal calculé', async () => {
    const { admin, contactId } = seed();
    const res = await request(app).post('/api/stagiaires').set(authHeader(admin.token)).send(stage(contactId, { nom: 'Pirate', email: 'x@y.z', gratification_mensuelle: 600 }));
    expect(res.status).toBe(201);
    expect(res.body.nom).toBe('Martin');
    expect(res.body.prenom).toBe('Léa');
    expect(res.body.email).toBe('lea@example.fr');
    expect(res.body.telephone).toBe('0600000000');
    expect(res.body.calcul.gratificationDue).toBe(true);
    expect(res.body.calcul.minimumTotal).toBeGreaterThan(0);
    expect(res.body.statut).toBeTruthy();
  });

  it('exige un contact, et refuse celui d\'un autre cabinet comme un contact inexistant', async () => {
    const { admin, contactId } = seed();
    const autre = seed();
    expect((await request(app).post('/api/stagiaires').set(authHeader(admin.token)).send(stage(''))).status).toBe(400);
    const etranger = await request(app).post('/api/stagiaires').set(authHeader(admin.token)).send(stage(autre.contactId));
    const inconnu = await request(app).post('/api/stagiaires').set(authHeader(admin.token)).send(stage('inconnu'));
    expect(etranger.status).toBe(400);
    expect(etranger.body.error).toBe(inconnu.body.error);
    expect((await request(app).post('/api/stagiaires').set(authHeader(admin.token)).send(stage(contactId))).status).toBe(201);
  });

  it('refuse le contact personnel d\'un autre utilisateur', async () => {
    const { tenantId, admin } = seed();
    fakeSupabaseAdmin.seed('contacts', [
      { id: `${tenantId}-perso`, tenant_id: tenantId, first_name: 'Ami', last_name: 'Proche', is_personal: true, owner_user_id: 'quelquun-d-autre' },
    ]);
    const res = await request(app).post('/api/stagiaires').set(authHeader(admin.token)).send(stage(`${tenantId}-perso`));
    expect(res.status).toBe(400);
  });

  it('valide le tuteur : une personne de l\'équipe, pas celle d\'un autre cabinet', async () => {
    const { tenantId, admin, contactId } = seed();
    const collegue = makeUser(tenantId, 'pm');
    const autre = seed();
    expect((await request(app).post('/api/stagiaires').set(authHeader(admin.token)).send(stage(contactId, { tuteur_id: collegue.userId }))).status).toBe(201);
    const refus = await request(app).post('/api/stagiaires').set(authHeader(admin.token)).send(stage(contactId, { tuteur_id: autre.admin.userId }));
    expect(refus.status).toBe(400);
    expect(refus.body.error).toContain('Tuteur');
  });

  it('valide les dates, les heures, l\'absence et la gratification', async () => {
    const { admin, contactId } = seed();
    const post = (extra: object) => request(app).post('/api/stagiaires').set(authHeader(admin.token)).send(stage(contactId, extra));
    expect((await post({ date_debut: 'pas-une-date' })).status).toBe(400);
    expect((await post({ date_debut: '2026-06-01', date_fin: '2026-05-01' })).status).toBe(400);
    expect((await post({ date_fin: '2040-01-01' })).status).toBe(400);
    expect((await post({ heures_par_semaine: 0 })).status).toBe(400);
    expect((await post({ heures_par_semaine: 60 })).status).toBe(400);
    expect((await post({ jours_absence: -1 })).status).toBe(400);
    expect((await post({ gratification_mensuelle: -5 })).status).toBe(400);
    expect((await post({ date_naissance: '2999-01-01' })).status).toBe(400);
    expect((await post({ interrompu: true, date_interruption: '2025-01-01' })).status).toBe(400);
  });

  it('signale un mineur et une durée au-delà de six mois', async () => {
    const { admin, contactId } = seed();
    const res = await request(app).post('/api/stagiaires').set(authHeader(admin.token))
      .send(stage(contactId, { date_fin: '2026-12-18', date_naissance: '2010-06-01' }));
    expect(res.status).toBe(201);
    const codes = res.body.calcul.alertes.map((a: any) => a.code);
    expect(codes).toContain('duree_max');
    expect(codes.some((c: string) => c === 'mineur' || c === 'moins_16_ans')).toBe(true);
  });

  it('liste, lit, modifie et supprime', async () => {
    const { admin, contactId } = seed();
    const { body: created } = await request(app).post('/api/stagiaires').set(authHeader(admin.token)).send(stage(contactId));
    const list = await request(app).get('/api/stagiaires').set(authHeader(admin.token));
    expect(list.body.map((s: any) => s.id)).toContain(created.id);
    expect((await request(app).get(`/api/stagiaires/${created.id}`).set(authHeader(admin.token))).status).toBe(200);

    const put = await request(app).put(`/api/stagiaires/${created.id}`).set(authHeader(admin.token)).send({ ecole: 'ENSAN', jours_absence: 2 });
    expect(put.status).toBe(200);
    expect(put.body.ecole).toBe('ENSAN');
    expect(put.body.date_debut).toBe('2026-03-02');
    expect((await request(app).put(`/api/stagiaires/${created.id}`).set(authHeader(admin.token)).send({ date_fin: '2026-01-01' })).status).toBe(400);

    expect((await request(app).delete(`/api/stagiaires/${created.id}`).set(authHeader(admin.token))).status).toBe(200);
    expect((await request(app).get(`/api/stagiaires/${created.id}`).set(authHeader(admin.token))).status).toBe(404);
  });

  it('garde les coordonnées de la fiche quand le contact disparaît', async () => {
    const { admin, contactId } = seed();
    const { body: created } = await request(app).post('/api/stagiaires').set(authHeader(admin.token)).send(stage(contactId));
    const contacts = fakeSupabaseAdmin.getTable('contacts');
    contacts.splice(0, contacts.length, ...contacts.filter((c: any) => c.id !== contactId));
    const res = await request(app).get(`/api/stagiaires/${created.id}`).set(authHeader(admin.token));
    expect(res.status).toBe(200);
    expect(res.body.contact_supprime).toBe(true);
    expect(res.body.nom).toBe('Martin');
  });

  it('retire les pièces jointes avec la fiche', async () => {
    const { tenantId, admin, contactId } = seed();
    const { body: created } = await request(app).post('/api/stagiaires').set(authHeader(admin.token)).send(stage(contactId));
    fakeSupabaseAdmin.seed('documents', [
      { id: `${tenantId}-conv`, tenant_id: tenantId, resource_type: 'stagiaires', resource_id: created.id, name: 'Convention', file_url: 'x', category: 'Stage' },
      { id: `${tenantId}-autre`, tenant_id: tenantId, resource_type: 'contacts', resource_id: contactId, name: 'Autre', file_url: 'y', category: 'Autre' },
    ]);
    expect((await request(app).delete(`/api/stagiaires/${created.id}`).set(authHeader(admin.token))).status).toBe(200);
    const restants = fakeSupabaseAdmin.getTable('documents').filter((d: any) => d.tenant_id === tenantId).map((d: any) => d.id);
    expect(restants).toEqual([`${tenantId}-autre`]);
  });

  it('cache les pièces des stagiaires aux autres rôles dans /api/documents', async () => {
    const { tenantId, admin, contactId } = seed();
    const administratif = makeUser(tenantId, 'administratif');
    const pm = makeUser(tenantId, 'pm');
    const { body: created } = await request(app).post('/api/stagiaires').set(authHeader(admin.token)).send(stage(contactId));
    const docId = `${tenantId}-conv`;
    fakeSupabaseAdmin.seed('documents', [
      { id: docId, tenant_id: tenantId, resource_type: 'stagiaires', resource_id: created.id, name: 'Convention', file_url: 'x', category: 'Stage' },
    ]);
    const ids = async (token: string, query = '') => (await request(app).get(`/api/documents${query}`).set(authHeader(token))).body.map((d: any) => d.id);
    expect(await ids(pm.token)).not.toContain(docId);
    expect(await ids(pm.token, '?resource_type=stagiaires')).toEqual([]);
    expect(await ids(administratif.token)).toContain(docId);
    expect(await ids(admin.token)).toContain(docId);
    expect((await request(app).get(`/api/documents/${docId}/versions`).set(authHeader(pm.token))).status).toBe(404);
    expect((await request(app).delete(`/api/documents/${docId}`).set(authHeader(pm.token))).status).toBe(404);
    expect((await request(app).post('/api/documents/link').set(authHeader(pm.token)).send({ resource_type: 'stagiaires', resource_id: created.id, url: 'https://exemple.fr' })).status).toBe(403);
    expect((await request(app).delete(`/api/documents/${docId}`).set(authHeader(administratif.token))).status).toBe(200);
  });

  it('donne la présence (nom et période) à tout membre du cabinet, sans rien d\'autre', async () => {
    const { tenantId, admin, contactId } = seed();
    const user = makeUser(tenantId, 'user');
    await request(app).post('/api/stagiaires').set(authHeader(admin.token)).send(stage(contactId, { ecole: 'ENSAN', date_naissance: '2004-01-01', gratification_mensuelle: 600 }));
    const res = await request(app).get('/api/stagiaires/presence').set(authHeader(user.token));
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    expect(Object.keys(res.body[0]).sort()).toEqual(['date_debut', 'date_fin', 'id', 'nom']);
    expect(res.body[0].nom).toBe('Léa Martin');
    const autre = seed();
    expect((await request(app).get('/api/stagiaires/presence').set(authHeader(autre.admin.token))).body).toEqual([]);
  });

  it('isole les cabinets : lecture, modification et suppression d\'une fiche étrangère donnent 404', async () => {
    const a = seed();
    const b = seed();
    const { body: created } = await request(app).post('/api/stagiaires').set(authHeader(a.admin.token)).send(stage(a.contactId));
    expect((await request(app).get('/api/stagiaires').set(authHeader(b.admin.token))).body).toEqual([]);
    expect((await request(app).get(`/api/stagiaires/${created.id}`).set(authHeader(b.admin.token))).status).toBe(404);
    expect((await request(app).put(`/api/stagiaires/${created.id}`).set(authHeader(b.admin.token)).send({ ecole: 'X' })).status).toBe(404);
    expect((await request(app).delete(`/api/stagiaires/${created.id}`).set(authHeader(b.admin.token))).status).toBe(404);
  });

  it('refuse de rattacher une fiche à un contact d\'un autre cabinet par modification', async () => {
    const a = seed();
    const b = seed();
    const { body: created } = await request(app).post('/api/stagiaires').set(authHeader(a.admin.token)).send(stage(a.contactId));
    const res = await request(app).put(`/api/stagiaires/${created.id}`).set(authHeader(a.admin.token)).send({ contact_id: b.contactId });
    expect(res.status).toBe(400);
  });
});
