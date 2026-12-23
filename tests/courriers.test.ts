// Registre du courrier : numérotation, isolation entre cabinets, conflit de saisie, pièces, tâche, rappel d'AR.
import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';
import { executerRappelsCourriers } from '../server/courrierReminders';

let app: Express;
beforeAll(async () => { app = await getTestApp(); });

const poster = (token: string, corps: object) => request(app).post('/api/courriers').set(authHeader(token)).send(corps);
const lettre = (over: object = {}) => ({ sens: 'sortant', date_courrier: '2026-12-18', objet: 'Mise en demeure', ...over });
const notifications = (userId: string) => fakeSupabaseAdmin.getTable('notification_outbox').filter(r => r.user_id === userId);

describe('Registre du courrier', () => {
  it('numérote par sens et par année, sans accepter un numéro du client', async () => {
    const { token } = makeUser(makeTenant());
    const a = await poster(token, lettre({ numero: 99, annee: 1999 }));
    expect(a.status).toBe(201);
    expect(a.body).toMatchObject({ annee: 2026, numero: 1, statut: 'a_traiter', mode_envoi: 'simple' });
    expect((await poster(token, lettre())).body.numero).toBe(2);
    expect((await poster(token, lettre({ sens: 'entrant' }))).body.numero).toBe(1);
    expect((await poster(token, lettre({ date_courrier: '2027-01-04' }))).body).toMatchObject({ annee: 2027, numero: 1 });
  });

  it('refuse une saisie invalide', async () => {
    const { token } = makeUser(makeTenant());
    for (const over of [{ objet: '  ' }, { sens: 'autre' }, { date_courrier: '2026-02-31' }, { mode_envoi: 'pigeon' }, { affranchissement: -1 }]) {
      expect((await poster(token, lettre(over))).status).toBe(400);
    }
  });

  it("isole les cabinets, y compris pour l'affaire et le contact liés", async () => {
    const tenantA = makeTenant();
    const a = makeUser(tenantA);
    const b = makeUser(makeTenant());
    const { body } = await poster(a.token, lettre());
    expect((await request(app).get(`/api/courriers/${body.id}`).set(authHeader(b.token))).status).toBe(404);
    expect((await request(app).put(`/api/courriers/${body.id}`).set(authHeader(b.token)).send({ objet: 'x' })).status).toBe(404);
    expect((await request(app).delete(`/api/courriers/${body.id}`).set(authHeader(b.token))).status).toBe(404);
    expect((await request(app).get('/api/courriers').set(authHeader(b.token))).body).toEqual([]);
    fakeSupabaseAdmin.seed('projects', [{ id: 'proj-courrier-a', tenant_id: tenantA, name: 'A' }]);
    expect((await poster(b.token, lettre({ project_id: 'proj-courrier-a' }))).status).toBe(400);
    expect((await poster(b.token, lettre({ responsable_id: a.userId }))).status).toBe(400);
  });

  it('modifie sans toucher au sens ni au numéro, et signale une saisie concurrente', async () => {
    const { token } = makeUser(makeTenant());
    const { body } = await poster(token, lettre({ mode_envoi: 'recommande_ar' }));
    const url = `/api/courriers/${body.id}`;
    const ok = await request(app).put(url).set(authHeader(token)).send({ sens: 'entrant', numero: 50, date_depot: '2026-12-18', date_courrier: '2027-01-02' });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ sens: 'sortant', annee: 2026, numero: 1, date_depot: '2026-12-18' });
    const perime = await request(app).put(url).set(authHeader(token)).send({ objet: 'Écrasé', base_updated_at: '2020-01-01T00:00:00.000Z' });
    expect(perime.status).toBe(409);
    expect(perime.body.code).toBe('DOC_STALE');
    const frais = await request(app).put(url).set(authHeader(token)).send({ objet: 'Corrigé', reponse_avant: '', base_updated_at: ok.body.updated_at });
    expect(frais.body).toMatchObject({ objet: 'Corrigé', reponse_avant: null });
  });

  it('prévient la personne à qui le courrier est confié, pas soi-même', async () => {
    const tenantId = makeTenant();
    const auteur = makeUser(tenantId);
    const collegue = makeUser(tenantId);
    await poster(auteur.token, lettre({ responsable_id: collegue.userId }));
    await poster(auteur.token, lettre({ responsable_id: auteur.userId }));
    expect(notifications(collegue.userId)).toHaveLength(1);
    expect(notifications(collegue.userId)[0].url).toMatch(/^\/courrier\//);
    expect(notifications(auteur.userId)).toHaveLength(0);
  });

  it('refuse de supprimer un courrier qui a des pièces jointes', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId);
    const { body } = await poster(token, lettre());
    const piece = await request(app).post('/api/documents').set(authHeader(token))
      .field('resource_type', 'courriers').field('resource_id', body.id).field('name', 'AR').field('category', 'Avis de réception')
      .attach('file', Buffer.from('%PDF-1.4'), { filename: 'ar.pdf', contentType: 'application/pdf' });
    expect(piece.status).toBe(201);
    const refus = await request(app).delete(`/api/courriers/${body.id}`).set(authHeader(token));
    expect(refus.status).toBe(409);
    expect(refus.body.code).toBe('COURRIER_HAS_FILES');
    const sans = await poster(token, lettre());
    expect((await request(app).delete(`/api/courriers/${sans.body.id}`).set(authHeader(token))).status).toBe(200);
  });

  it('crée une seule tâche de suivi', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId);
    const { body } = await poster(token, lettre({ reponse_avant: '2099-01-08' }));
    const url = `/api/courriers/${body.id}/task`;
    const un = await request(app).post(url).set(authHeader(token)).send({});
    expect(un.status).toBe(201);
    expect(un.body.courrier.statut).toBe('en_cours');
    expect((await request(app).post(url).set(authHeader(token)).send({})).body.already_exists).toBe(true);
    const taches = fakeSupabaseAdmin.getTable('tasks').filter(t => t.tenant_id === tenantId);
    expect(taches).toHaveLength(1);
    expect(taches[0]).toMatchObject({ title: 'Courrier S-2026-001 : Mise en demeure', due_date: '2099-01-08' });
  });
});

describe("Rappel de l'accusé de réception", () => {
  const J15 = new Date('2027-01-02T10:00:00Z');

  it('rappelle une seule fois au 15e jour, jamais avant ni si le pli est revenu', async () => {
    const { token, userId } = makeUser(makeTenant());
    const rar = (over: object = {}) => poster(token, lettre({ mode_envoi: 'recommande_ar', date_depot: '2026-12-18', ...over }));
    const attendu = await rar();
    await rar({ date_ar: '2026-12-20' });
    await rar({ issue: 'refuse' });
    await rar({ statut: 'traite' });
    await poster(token, lettre({ date_depot: '2026-12-18' }));

    await executerRappelsCourriers(fakeSupabaseAdmin, new Date('2027-01-01T10:00:00Z'));
    expect(notifications(userId)).toHaveLength(0);
    await executerRappelsCourriers(fakeSupabaseAdmin, J15);
    await executerRappelsCourriers(fakeSupabaseAdmin, J15);
    expect(notifications(userId)).toHaveLength(1);
    expect(notifications(userId)[0].url).toBe(`/courrier/${attendu.body.id}`);

    // Nouveau dépôt : le délai repart.
    await request(app).put(`/api/courriers/${attendu.body.id}`).set(authHeader(token)).send({ date_depot: '2027-01-05' });
    await executerRappelsCourriers(fakeSupabaseAdmin, new Date('2027-01-20T10:00:00Z'));
    expect(notifications(userId)).toHaveLength(2);
  });
});
