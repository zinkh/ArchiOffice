// Régularisations d'offres irrégulières (ACT, F3) : server/routes/actRegularisations.ts
import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';

let app: Express;
beforeAll(async () => { app = await getTestApp(); });

function cabinet() {
  const tenantId = makeTenant();
  const { token } = makeUser(tenantId);
  return { tenantId, auth: authHeader(token) };
}

function affaire(tenantId: string) {
  const id = `p-reg-${crypto.randomUUID()}`;
  fakeSupabaseAdmin.seed('projects', [{ id, tenant_id: tenantId, name: 'IUT Longwy', client: 'UL', status: 'en_cours' }]);
  return id;
}

const url = (p: string) => `/api/projects/${p}/act-regularisations`;
const MOTIF = 'Postes manquants au lot 7';

async function ouvrir(auth: any, p: string, extra: Record<string, unknown> = {}) {
  return request(app).post(url(p)).set(auth).send({
    lot_id: 'lot7', entreprise_id: 'e1', signalement_code: 'incomplete', motif: MOTIF, ...extra,
  });
}

describe('Régularisations : création', () => {
  it('ouvre une demande, auteur et date posés par le serveur', async () => {
    const { auth, tenantId } = cabinet();
    const p = affaire(tenantId);
    const r = await ouvrir(auth, p, { demande_par: 'Usurpateur', demandee_le: '2000-01-01T00:00:00Z' });
    expect(r.status).toBe(201);
    expect(r.body.statut).toBe('demandee');
    expect(r.body.demande_par).not.toBe('Usurpateur');
    expect(r.body.demandee_le).not.toBe('2000-01-01T00:00:00Z');
  });

  it('refuse un signalement non régularisable (non titulaire, hors secteur)', async () => {
    const { auth, tenantId } = cabinet();
    const p = affaire(tenantId);
    for (const code of ['non_titulaire', 'hors_secteur']) {
      const r = await ouvrir(auth, p, { signalement_code: code });
      expect(r.status).toBe(409);
      expect(r.body.code).toBe('NON_REGULARISABLE');
    }
    expect((await ouvrir(auth, p, { signalement_code: 'inconnu' })).body.code).toBe('SIGNALEMENT_INCONNU');
  });

  it('exige un motif écrit d\'au moins 10 caractères', async () => {
    const { auth, tenantId } = cabinet();
    const p = affaire(tenantId);
    const r = await ouvrir(auth, p, { motif: 'court' });
    expect(r.status).toBe(400);
    expect(r.body.code).toBe('MOTIF_REQUIS');
  });

  it('une affaire d\'un autre cabinet est introuvable', async () => {
    const a = cabinet();
    const b = cabinet();
    const p = affaire(a.tenantId);
    expect((await ouvrir(b.auth, p)).status).toBe(404);
    expect((await request(app).get(url(p)).set(b.auth)).status).toBe(404);
  });
});

describe('Régularisations : réponse et décision', () => {
  const AVANT = { prix: { a1: 10, a2: null } };
  const AJOUT = { prix: { a1: 10, a2: null, a3: 25 } };
  const CHANGE = { prix: { a1: 12, a2: null } };

  it('un simple ajout est une régularisation, acceptable avec motif', async () => {
    const { auth, tenantId } = cabinet();
    const p = affaire(tenantId);
    const id = (await ouvrir(auth, p)).body.id;
    const recue = await request(app).put(`${url(p)}/${id}`).set(auth).send({ statut: 'recue', avant: AVANT, apres: AJOUT });
    expect(recue.status).toBe(200);
    expect(recue.body.type).toBe('regularisation');
    expect(recue.body.reponse_le).toBeTruthy();
    const sansMotif = await request(app).put(`${url(p)}/${id}`).set(auth).send({ statut: 'acceptee' });
    expect(sansMotif.body.code).toBe('MOTIF_REQUIS');
    const ok = await request(app).put(`${url(p)}/${id}`).set(auth).send({ statut: 'acceptee', decision_motif: 'Ajout seul, offre inchangée' });
    expect(ok.status).toBe(200);
    expect(ok.body.statut).toBe('acceptee');
    expect(ok.body.decide_par).toBeTruthy();
    expect(ok.body.decide_le).toBeTruthy();
  });

  it('un prix déjà remis modifié est une modification, jamais acceptée comme régularisation', async () => {
    const { auth, tenantId } = cabinet();
    const p = affaire(tenantId);
    const id = (await ouvrir(auth, p)).body.id;
    const recue = await request(app).put(`${url(p)}/${id}`).set(auth).send({ statut: 'recue', avant: AVANT, apres: CHANGE });
    expect(recue.body.type).toBe('modification');
    const r = await request(app).put(`${url(p)}/${id}`).set(auth).send({ statut: 'acceptee', decision_motif: 'Prix revu à la hausse' });
    expect(r.status).toBe(409);
    expect(r.body.code).toBe('MODIFICATION_NON_REGULARISABLE');
    const refus = await request(app).put(`${url(p)}/${id}`).set(auth).send({ statut: 'refusee', decision_motif: 'Modification de l\'offre' });
    expect(refus.status).toBe(200);
  });

  it('la réponse exige ce qui était remis avant et après', async () => {
    const { auth, tenantId } = cabinet();
    const p = affaire(tenantId);
    const id = (await ouvrir(auth, p)).body.id;
    const r = await request(app).put(`${url(p)}/${id}`).set(auth).send({ statut: 'recue' });
    expect(r.status).toBe(400);
    expect(r.body.code).toBe('ELEMENTS_REQUIS');
  });

  it('une décision est définitive et le statut reste cohérent', async () => {
    const { auth, tenantId } = cabinet();
    const p = affaire(tenantId);
    const id = (await ouvrir(auth, p)).body.id;
    await request(app).put(`${url(p)}/${id}`).set(auth).send({ statut: 'refusee', decision_motif: 'Hors délai accordé' });
    const rouvre = await request(app).put(`${url(p)}/${id}`).set(auth).send({ statut: 'demandee' });
    expect(rouvre.status).toBe(409);
    expect(rouvre.body.code).toBe('DEMANDE_TERMINEE');
    expect((await request(app).put(`${url(p)}/${id}`).set(auth).send({ statut: 'nimporte' })).body.code).toBe('STATUT_INCONNU');
  });

  it('une demande d\'un autre cabinet est introuvable et la liste reste cloisonnée', async () => {
    const a = cabinet();
    const b = cabinet();
    const pa = affaire(a.tenantId);
    const pb = affaire(b.tenantId);
    const id = (await ouvrir(a.auth, pa)).body.id;
    expect((await request(app).put(`${url(pb)}/${id}`).set(b.auth).send({ statut: 'refusee', decision_motif: 'Tentative étrangère' })).status).toBe(404);
    expect((await request(app).get(url(pb)).set(b.auth)).body).toHaveLength(0);
    expect((await request(app).get(url(pa)).set(a.auth)).body).toHaveLength(1);
  });
});
