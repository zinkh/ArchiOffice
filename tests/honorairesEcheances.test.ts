// Échéancier des honoraires : CRUD, filtres de période, import du classeur et étanchéité entre cabinets.
import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';

let app: Express;
beforeAll(async () => { app = await getTestApp(); });

const URL = '/api/honoraires-echeances';

function monter() {
  const tenantId = makeTenant();
  const { token } = makeUser(tenantId);
  const projectId = `p-${tenantId}`;
  fakeSupabaseAdmin.seed('projects', [{ id: projectId, tenant_id: tenantId, name: 'GS Jean Macé Vandoeuvre', project_code: '17011' }]);
  return { tenantId, token, projectId };
}

describe('Échéancier des honoraires', () => {
  it('crée, filtre par période, modifie et supprime une échéance', async () => {
    const { token, projectId } = monter();
    const a = await request(app).post(URL).set(authHeader(token)).send({ project_id: projectId, date_prevue: '2026-03', montant_ht: '1 500,50' });
    expect(a.status).toBe(201);
    expect(a.body).toMatchObject({ montant_ht: 1500.5, date_prevue: '2026-03-01', statut: 'prevu' });
    await request(app).post(URL).set(authHeader(token)).send({ project_id: projectId, date_prevue: '2026-09-15', montant_ht: 800 });

    const mars = await request(app).get(`${URL}?from=2026-01&to=2026-06`).set(authHeader(token));
    expect(mars.body.echeances).toHaveLength(1);
    expect(mars.body.projets[0].project_code).toBe('17011');

    const maj = await request(app).put(`${URL}/${a.body.id}`).set(authHeader(token)).send({ statut: 'paye' });
    expect(maj.body.statut).toBe('paye');
    expect((await request(app).delete(`${URL}/${a.body.id}`).set(authHeader(token))).status).toBe(200);
    expect((await request(app).get(URL).set(authHeader(token))).body.echeances).toHaveLength(1);
  });

  it('refuse un montant nul, un statut inconnu et une affaire d\'un autre cabinet', async () => {
    const { token, projectId } = monter();
    const autre = monter();
    const post = (b: object) => request(app).post(URL).set(authHeader(token)).send(b);
    expect((await post({ project_id: projectId, date_prevue: '2026-03', montant_ht: 0 })).status).toBe(400);
    expect((await post({ project_id: projectId, date_prevue: '2026-03', montant_ht: 10, statut: 'x' })).status).toBe(400);
    expect((await post({ project_id: autre.projectId, date_prevue: '2026-03', montant_ht: 10 })).status).toBe(400);
  });

  it('ne laisse ni lire, ni modifier, ni supprimer l\'échéance d\'un autre cabinet', async () => {
    const a = monter();
    const b = monter();
    const e = await request(app).post(URL).set(authHeader(a.token)).send({ project_id: a.projectId, date_prevue: '2026-03', montant_ht: 10 });
    expect((await request(app).get(URL).set(authHeader(b.token))).body.echeances).toHaveLength(0);
    expect((await request(app).put(`${URL}/${e.body.id}`).set(authHeader(b.token)).send({ statut: 'paye' })).status).toBe(404);
    expect((await request(app).delete(`${URL}/${e.body.id}`).set(authHeader(b.token))).status).toBe(404);
  });

  it('importe un classeur : rapproche par numéro, n\'importe pas deux fois, ignore ce qui n\'est pas choisi', async () => {
    const { token, projectId } = monter();
    const affaires = [
      { code: '17011', nom: 'GS Jean Macé Vandoeuvre', feuille: 'Planning', echeances: [
        { date: '2026-03-01', montant: 3160, statut: 'paye', note: '3' },
        { date: '2026-05-01', montant: 664, statut: 'prevu', note: null },
        { date: '2026-05-01', montant: 664, statut: 'prevu', note: null },
      ] },
      { code: '99999', nom: 'Inconnue', feuille: 'Planning', echeances: [{ date: '2026-01-01', montant: 1, statut: 'prevu', note: null }] },
    ];
    const apercu = await request(app).post(`${URL}/import/preview`).set(authHeader(token)).send({ affaires });
    expect(apercu.body.affaires.map((x: any) => x.project_id)).toEqual([projectId, null]);
    expect(apercu.body.affaires[0]).toMatchObject({ nb: 3, total: 4488 });
    expect((await request(app).get(URL).set(authHeader(token))).body.echeances).toHaveLength(0);

    const choix = { '0': projectId, '1': null };
    const un = await request(app).post(`${URL}/import/commit`).set(authHeader(token)).send({ affaires, choix });
    expect(un.body).toMatchObject({ crees: 3, dejaPresentes: 0, ignorees: ['99999 Inconnue'] });
    const deux = await request(app).post(`${URL}/import/commit`).set(authHeader(token)).send({ affaires, choix });
    expect(deux.body).toMatchObject({ crees: 0, dejaPresentes: 3 });
    expect((await request(app).get(URL).set(authHeader(token))).body.echeances).toHaveLength(3);
  });
});
