// Circuits de validation : modèles réservés aux administrateurs, lancement sur une fiche VISA,
// décisions (parallèle, rejet motivé, droits), relances, étanchéité entre cabinets.
import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';
import { executerRelancesValidation } from '../server/validationCircuits';

let app: Express;
beforeAll(async () => { app = await getTestApp(); });

function monter() {
  const tenantId = makeTenant();
  const admin = makeUser(tenantId, 'admin');
  const verif = makeUser(tenantId);
  const bet = makeUser(tenantId);
  const intrus = makeUser(tenantId);
  // Rôle tenu dans le cabinet : désignation « par rôle ».
  fakeSupabaseAdmin.getTable('tenant_memberships').forEach((m: any) => { if (m.user_id === bet.userId) m.role = 'BET'; });
  const projectId = `p-${tenantId}`;
  const visaId = `v-${tenantId}`;
  fakeSupabaseAdmin.seed('projects', [{ id: projectId, tenant_id: tenantId }]);
  fakeSupabaseAdmin.seed('visas', [{ id: visaId, tenant_id: tenantId, project_id: projectId, title: 'Visa', entreprise_nom: 'Toitures Martin', numero_envoi: 1, date_visa: null }]);
  return { tenantId, admin, verif, bet, intrus, projectId, visaId };
}

const graphe = (verifId: string) => ({
  nodes: [
    { id: 'd', type: 'debut', position: { x: 0, y: 0 }, data: {} },
    { id: 'verif', type: 'etape', position: { x: 0, y: 100 }, data: { libelle: 'Vérification', assignes: [{ type: 'personne', user_id: verifId }], regle: 'un', delai_jours: 2 } },
    { id: 'bet', type: 'etape', position: { x: 200, y: 100 }, data: { libelle: 'BET', assignes: [{ type: 'role', role: 'bet' }], regle: 'un' } },
    { id: 'ok', type: 'fin', position: { x: 0, y: 300 }, data: { issue: 'approuve' } },
    { id: 'ko', type: 'fin', position: { x: 200, y: 300 }, data: { issue: 'rejete' } },
  ],
  edges: [
    { id: 'e1', source: 'd', target: 'verif', sourceHandle: null },
    { id: 'e2', source: 'd', target: 'bet', sourceHandle: null },
    { id: 'e3', source: 'verif', target: 'ok', sourceHandle: 'approuve' },
    { id: 'e4', source: 'bet', target: 'ok', sourceHandle: 'approuve' },
    { id: 'e5', source: 'verif', target: 'ko', sourceHandle: 'rejete' },
    { id: 'e6', source: 'bet', target: 'ko', sourceHandle: 'rejete' },
  ],
});

async function creerCircuit(ctx: ReturnType<typeof monter>, extra: Record<string, unknown> = {}) {
  const r = await request(app).post('/api/validation-circuits').set(authHeader(ctx.admin.token))
    .send({ domaine: 'visa', nom: 'Visa standard', graphe: graphe(ctx.verif.userId), par_defaut: true, ...extra });
  expect(r.status).toBe(201);
  return r.body;
}

const lancer = (ctx: ReturnType<typeof monter>, token = ctx.admin.token, extra: Record<string, unknown> = {}) =>
  request(app).post(`/api/projects/${ctx.projectId}/validations`).set(authHeader(token)).send({ domaine: 'visa', objet_id: ctx.visaId, ...extra });

const decider = (ctx: ReturnType<typeof monter>, id: string, token: string, corps: Record<string, unknown>) =>
  request(app).post(`/api/projects/${ctx.projectId}/validations/${id}/decision`).set(authHeader(token)).send(corps);

describe('Circuits de validation : modèles', () => {
  it('réserve l’écriture aux administrateurs et garde un circuit incomplet en brouillon', async () => {
    const ctx = monter();
    const refus = await request(app).post('/api/validation-circuits').set(authHeader(ctx.verif.token)).send({ nom: 'X', graphe: graphe(ctx.verif.userId) });
    expect(refus.status).toBe(403);

    const brouillon = await request(app).post('/api/validation-circuits').set(authHeader(ctx.admin.token))
      .send({ domaine: 'visa', nom: 'Brouillon', graphe: { nodes: [], edges: [] }, par_defaut: true });
    expect(brouillon.status).toBe(201);
    expect(brouillon.body.actif).toBe(false);
    expect(brouillon.body.par_defaut).toBe(false);
    expect(brouillon.body.erreurs.length).toBeGreaterThan(0);

    const ok = await creerCircuit(ctx);
    expect(ok.erreurs).toEqual([]);
    expect(ok.par_defaut).toBe(true);

    const liste = await request(app).get('/api/validation-circuits?domaine=visa').set(authHeader(ctx.verif.token));
    expect(liste.status).toBe(200);
    expect(liste.body.map((c: any) => c.nom)).toEqual(['Visa standard', 'Brouillon']);
  });

  it('refuse une modification sur une révision périmée', async () => {
    const ctx = monter();
    const c = await creerCircuit(ctx);
    const r1 = await request(app).put(`/api/validation-circuits/${c.id}`).set(authHeader(ctx.admin.token)).send({ nom: 'V2', revision: c.revision });
    expect(r1.status).toBe(200);
    expect(r1.body.revision).toBe(c.revision + 1);
    const r2 = await request(app).put(`/api/validation-circuits/${c.id}`).set(authHeader(ctx.admin.token)).send({ nom: 'V3', revision: c.revision });
    expect(r2.status).toBe(409);
    expect(r2.body.code).toBe('DOC_STALE');
  });

  it('ne laisse ni lire ni modifier le circuit d’un autre cabinet', async () => {
    const a = monter();
    const b = monter();
    const c = await creerCircuit(a);
    const put = await request(app).put(`/api/validation-circuits/${c.id}`).set(authHeader(b.admin.token)).send({ nom: 'Volé' });
    expect(put.status).toBe(404);
    const liste = await request(app).get('/api/validation-circuits?domaine=visa').set(authHeader(b.admin.token));
    expect(liste.body).toEqual([]);
    const lance = await lancer(b, b.admin.token, { circuit_id: c.id });
    // Le visa de b existe, le circuit de a n'existe pas pour b.
    expect(lance.status).toBe(404);
  });
});

describe('Circuits de validation : exécution sur une fiche VISA', () => {
  it('ouvre les étapes parallèles, n’accepte que les personnes désignées et date le visa une fois approuvé', async () => {
    const ctx = monter();
    await creerCircuit(ctx);
    const r = await lancer(ctx);
    expect(r.status).toBe(201);
    expect(r.body.statut).toBe('en_cours');
    expect(r.body.actives.map((a: any) => a.node_id).sort()).toEqual(['bet', 'verif']);
    expect(r.body.valideurs.bet).toEqual([ctx.bet.userId]);

    const deux = await lancer(ctx);
    expect(deux.status).toBe(409);

    const intrus = await decider(ctx, r.body.id, ctx.intrus.token, { node_id: 'verif', decision: 'approuve' });
    expect(intrus.status).toBe(403);

    const aTraiter = await request(app).get('/api/validations/a-traiter').set(authHeader(ctx.verif.token));
    expect(aTraiter.body.map((i: any) => i.id)).toEqual([r.body.id]);

    const v = await decider(ctx, r.body.id, ctx.verif.token, { node_id: 'verif', decision: 'approuve' });
    expect(v.status).toBe(200);
    expect(v.body.actives.map((a: any) => a.node_id)).toEqual(['bet']);
    const encore = await decider(ctx, r.body.id, ctx.verif.token, { node_id: 'verif', decision: 'approuve' });
    expect(encore.status).toBe(409);

    const b = await decider(ctx, r.body.id, ctx.bet.token, { node_id: 'bet', decision: 'approuve', commentaire: 'RAS' });
    expect(b.body.statut).toBe('approuve');
    expect(b.body.actions).toHaveLength(2);
    const visa = fakeSupabaseAdmin.getTable('visas').find((x: any) => x.id === ctx.visaId);
    expect(visa!.date_visa).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    const notifs = fakeSupabaseAdmin.getTable('notification_outbox').filter((n: any) => n.user_id === ctx.verif.userId);
    expect(notifs.some((n: any) => n.title === 'À valider : Vérification')).toBe(true);
  });

  it('exige un motif pour rejeter et arrête le circuit sur une fin rejetée', async () => {
    const ctx = monter();
    await creerCircuit(ctx);
    const r = await lancer(ctx);
    const sansMotif = await decider(ctx, r.body.id, ctx.bet.token, { node_id: 'bet', decision: 'rejete' });
    expect(sansMotif.status).toBe(400);
    const rejet = await decider(ctx, r.body.id, ctx.bet.token, { node_id: 'bet', decision: 'rejete', commentaire: 'Note de calcul absente' });
    expect(rejet.body.statut).toBe('rejete');
    expect(rejet.body.actives).toEqual([]);
    // Un nouveau circuit peut ensuite être lancé.
    expect((await lancer(ctx)).status).toBe(201);
  });

  it('refuse de lancer un circuit dont une étape n’a personne dans le cabinet', async () => {
    const ctx = monter();
    const g = graphe(ctx.verif.userId);
    (g.nodes[2].data as any).assignes = [{ type: 'role', role: 'Géomètre' }];
    await creerCircuit(ctx, { graphe: g });
    const r = await lancer(ctx);
    expect(r.status).toBe(400);
    expect(r.body.code).toBe('ETAPE_SANS_VALIDEUR');
  });

  it('laisse annuler la personne qui a lancé, pas une autre', async () => {
    const ctx = monter();
    await creerCircuit(ctx);
    const r = await lancer(ctx, ctx.verif.token);
    const non = await request(app).post(`/api/projects/${ctx.projectId}/validations/${r.body.id}/annuler`).set(authHeader(ctx.intrus.token));
    expect(non.status).toBe(403);
    const oui = await request(app).post(`/api/projects/${ctx.projectId}/validations/${r.body.id}/annuler`).set(authHeader(ctx.verif.token));
    expect(oui.status).toBe(200);
    expect(oui.body.statut).toBe('annule');
    const apres = await decider(ctx, r.body.id, ctx.verif.token, { node_id: 'verif', decision: 'approuve' });
    expect(apres.status).toBe(409);
  });

  it('relance une étape en retard une seule fois par jour', async () => {
    const ctx = monter();
    await creerCircuit(ctx);
    const r = await lancer(ctx);
    const inst = fakeSupabaseAdmin.getTable('validation_instances').find((i: any) => i.id === r.body.id);
    inst!.lance_le = new Date(Date.now() - 3 * 86_400_000).toISOString();
    inst!.relances = {};
    const compter = () => fakeSupabaseAdmin.getTable('notification_outbox')
      .filter((n: any) => n.user_id === ctx.verif.userId && n.title === 'Relance : Vérification').length;
    await executerRelancesValidation(fakeSupabaseAdmin);
    expect(compter()).toBe(1);
    await executerRelancesValidation(fakeSupabaseAdmin);
    expect(compter()).toBe(1);
  });
});
