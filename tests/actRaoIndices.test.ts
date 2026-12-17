// Indices du RAO (ACT, F5) : server/routes/actRaoIndices.ts
import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';

let app: Express;
beforeAll(async () => { app = await getTestApp(); });

let n = 0;
function monter(avecConsultation = true) {
  const tenantId = makeTenant();
  const { token } = makeUser(tenantId);
  const projectId = `ri-p${++n}`;
  const lot7 = `${projectId}-l7`;
  fakeSupabaseAdmin.seed('projects', [{ id: projectId, tenant_id: tenantId, name: 'IUT Longwy', client: 'UL', status: 'Planning' }]);
  fakeSupabaseAdmin.seed('project_lots', [{ id: lot7, tenant_id: tenantId, project_id: projectId, lot_number: '7', lot_title: 'Électricité' }]);
  if (avecConsultation) ecrireConsultation(tenantId, projectId, lot7, 30000);
  return { tenantId, projectId, lot7, auth: authHeader(token), url: `/api/projects/${projectId}/act-rao-indices` };
}

function ecrireConsultation(tenantId: string, projectId: string, lot7: string, montant: number) {
  const table = fakeSupabaseAdmin.getTable('act_data') as any[];
  const consultation = {
    entreprises: [{ id: 'dessa', nom: 'DESSA' }, { id: 'gct', nom: 'GCT' }],
    offres: [
      { lot_id: lot7, entreprise_id: 'dessa', montant_base: montant, conforme: true },
      { lot_id: lot7, entreprise_id: 'gct', montant_base: 36000, conforme: true },
    ],
    attributions: [{ lot_id: lot7, entreprise_id: 'dessa', montant }],
  };
  const ligne = table.find(r => r.tenant_id === tenantId && r.project_id === projectId);
  if (ligne) ligne.consultation = consultation;
  else fakeSupabaseAdmin.seed('act_data', [{ id: crypto.randomUUID(), tenant_id: tenantId, project_id: projectId, consultation }]);
}

const MOTIF = 'Diffusion aux membres du jury';

describe('Diffusion d\'un indice du RAO', () => {
  it('crée l\'indice A, auteur et date posés par le serveur, sans rien envoyer d\'autre que le motif', async () => {
    const a = monter();
    const r = await request(app).post(a.url).set(a.auth).send({ motif: MOTIF, indice: 'Z', diffuse_par: 'Usurpateur', recapitulatif: { faux: true } });
    expect(r.status).toBe(201);
    expect(r.body.indice).toBe('A');
    expect(r.body.diffuse_par).not.toBe('Usurpateur');
    const stocke = (fakeSupabaseAdmin.getTable('act_rao_indices') as any[]).find(i => i.project_id === a.projectId);
    expect(stocke.recapitulatif.totalRetenuHT).toBe(30000);
    expect(stocke.recapitulatif.faux).toBeUndefined();
  });

  it('exige un motif écrit d\'au moins 10 caractères', async () => {
    const a = monter();
    const r = await request(app).post(a.url).set(a.auth).send({ motif: 'court' });
    expect(r.status).toBe(400);
    expect(r.body.code).toBe('MOTIF_REQUIS');
    expect((fakeSupabaseAdmin.getTable('act_rao_indices') as any[]).filter(i => i.project_id === a.projectId)).toHaveLength(0);
  });

  it('refuse un second indice tant que rien n\'a changé, puis numérote B après un changement', async () => {
    const a = monter();
    expect((await request(app).post(a.url).set(a.auth).send({ motif: MOTIF })).status).toBe(201);
    const rejeu = await request(app).post(a.url).set(a.auth).send({ motif: MOTIF });
    expect(rejeu.status).toBe(409);
    expect(rejeu.body.code).toBe('AUCUN_CHANGEMENT');
    ecrireConsultation(a.tenantId, a.projectId, a.lot7, 28000);
    const b = await request(app).post(a.url).set(a.auth).send({ motif: 'Offre revue à la baisse' });
    expect(b.status).toBe(201);
    expect(b.body.indice).toBe('B');
    const liste = await request(app).get(a.url).set(a.auth);
    expect(liste.body.map((i: any) => i.indice)).toEqual(['A', 'B']);
    expect(liste.body[0].recapitulatif).toBeUndefined();
  });

  it('refuse de diffuser sans consultation', async () => {
    const a = monter(false);
    const r = await request(app).post(a.url).set(a.auth).send({ motif: MOTIF });
    expect(r.status).toBe(409);
    expect(r.body.code).toBe('CONSULTATION_ABSENTE');
  });

  it('une affaire d\'un autre cabinet est introuvable', async () => {
    const a = monter();
    const autre = authHeader(makeUser(makeTenant()).token);
    expect((await request(app).post(a.url).set(autre).send({ motif: MOTIF })).status).toBe(404);
    expect((await request(app).get(a.url).set(autre)).status).toBe(404);
    expect((await request(app).get(`${a.url}/comparer`).set(autre)).status).toBe(404);
  });
});

describe('Comparaison des indices (lecture seule)', () => {
  it('compare l\'indice A au RAO de travail modifié depuis', async () => {
    const a = monter();
    await request(app).post(a.url).set(a.auth).send({ motif: MOTIF });
    ecrireConsultation(a.tenantId, a.projectId, a.lot7, 28000);
    const avant = JSON.stringify(fakeSupabaseAdmin.getTable('act_rao_indices'));
    const r = await request(app).get(`${a.url}/comparer`).set(a.auth);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ de: 'A', vers: 'travail', identique: false });
    expect(r.body.changements.some((c: any) => c.champ === 'Total retenu HT' && c.apres.includes('28'))).toBe(true);
    expect(JSON.stringify(fakeSupabaseAdmin.getTable('act_rao_indices'))).toBe(avant);
  });

  it('deux indices, et un indice inconnu ou aucun indice diffusé', async () => {
    const a = monter();
    expect((await request(app).get(`${a.url}/comparer`).set(a.auth)).body.code).toBe('AUCUN_INDICE');
    await request(app).post(a.url).set(a.auth).send({ motif: MOTIF });
    ecrireConsultation(a.tenantId, a.projectId, a.lot7, 28000);
    await request(app).post(a.url).set(a.auth).send({ motif: 'Offre revue à la baisse' });
    const ab = await request(app).get(`${a.url}/comparer?de=A&vers=B`).set(a.auth);
    expect(ab.body).toMatchObject({ de: 'A', vers: 'B', identique: false });
    const inconnu = await request(app).get(`${a.url}/comparer?de=A&vers=Q`).set(a.auth);
    expect(inconnu.status).toBe(404);
    expect(inconnu.body.code).toBe('INDICE_INCONNU');
  });
});
