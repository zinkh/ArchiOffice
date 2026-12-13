// Modifications d'agent dans le CCTP et le DPGF : journal, validation, annulation.
// Passe par les vraies routes (écriture d'agent puis /api/agent-changes/*) sur le faux Supabase.
import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';
import { hashDocument, summarizeOperation } from '../server/agentChanges';

let app: Express;
beforeAll(async () => { app = await getTestApp(); });

const doc = () => ({
  id: 'd1', projectId: 'p1', titre: 'DPGF', version: '1.0', statut: 'draft', totalHT: 0, TVA: 20, totalTTC: 0,
  lots: [{ id: 'l5', numero: '05', titre: 'Menuiseries', sousTotal: 0, chapitres: [
    { id: 'c5b', numero: '3', titre: 'DESCRIPTION DES OUVRAGES', lignes: [
      { id: 'k', numero: '3.1', designation: 'Porte', unite: 'u', quantite: 1, prixUnitaire: 100, prixTotal: 100, type: 'ouvrage' },
    ] },
  ] }],
});

let seq = 0;
function setup() {
  seq += 1;
  const tenantId = makeTenant();
  const { userId, token } = makeUser(tenantId);
  const projectId = `chg-${seq}`;
  fakeSupabaseAdmin.seed('dpgfs', [{ id: `dpgf-${projectId}`, tenant_id: tenantId, project_id: projectId, data: JSON.stringify(doc()), offres: [] }]);
  fakeSupabaseAdmin.seed('projects', [{ id: projectId, tenant_id: tenantId, name: 'Villa Martin' }]);
  const stocke = () => fakeSupabaseAdmin.getTable('dpgfs').find((r: any) => r.project_id === projectId)!.data as string;
  const agentAdds = (t = token) => request(app).post(`/api/projects/${projectId}/dpgf/lignes`).set(authHeader(t))
    .send({ action: 'add_lignes', lot: '5', lignes: [{ designation: 'Fenêtre', unite: 'u', quantite: 2, prix_unitaire: 150 }] });
  return { tenantId, userId, token, projectId, stocke, agentAdds };
}

describe('journal des écritures d\'agent', () => {
  it('une écriture de lignes est journalisée avec l\'état avant et l\'empreinte de l\'état après', async () => {
    const { tenantId, userId, projectId, stocke, agentAdds } = setup();
    const avant = stocke();
    const res = await agentAdds();
    expect(res.status).toBe(200);
    expect(res.body.change_id).toBeTruthy();
    const row = fakeSupabaseAdmin.getTable('agent_changes').find((r: any) => r.id === res.body.change_id)!;
    expect(row).toMatchObject({ tenant_id: tenantId, user_id: userId, project_id: projectId, resource: 'dpgf', status: 'pending' });
    expect(row.before_data).toBe(avant);
    expect(row.after_hash).toBe(hashDocument(stocke()));
    expect(row.summary).toContain('DPGF');
  });

  it('une écriture de texte CCTP est journalisée comme « cctp »', async () => {
    const { token, projectId } = setup();
    const res = await request(app).post(`/api/projects/${projectId}/cctp/textes`).set(authHeader(token))
      .send({ action: 'set_texte', cible: 'lot', lot: '5', texte: 'Texte du lot' });
    expect(res.status).toBe(200);
    const row = fakeSupabaseAdmin.getTable('agent_changes').find((r: any) => r.id === res.body.change_id)!;
    expect(row.resource).toBe('cctp');
  });

  it('un aperçu (dry_run) n\'écrit rien et ne journalise rien', async () => {
    const { token, projectId, stocke } = setup();
    const avant = stocke();
    const res = await request(app).post(`/api/projects/${projectId}/dpgf/lignes`).set(authHeader(token))
      .send({ action: 'delete_ligne', id: 'k', dry_run: true });
    expect(res.status).toBe(200);
    expect(res.body.change_id).toBeUndefined();
    expect(stocke()).toBe(avant);
  });
});

describe('GET /api/agent-changes/pending', () => {
  it('liste les modifications de la personne avec le nom de l\'affaire, sans jamais exposer le document', async () => {
    const { token, agentAdds } = setup();
    const other = setup();
    await agentAdds();
    await other.agentAdds();
    const res = await request(app).get('/api/agent-changes/pending').set(authHeader(token));
    expect(res.status).toBe(200);
    expect(res.body.change_count).toBe(1);
    expect(res.body.items[0]).toMatchObject({ project_name: 'Villa Martin', resource: 'dpgf', revertible: true });
    expect(JSON.stringify(res.body)).not.toContain('Porte');
  });

  it('exige une session', async () => {
    expect((await request(app).get('/api/agent-changes/pending')).status).toBe(401);
  });
});

describe('validation et annulation', () => {
  it('valider garde la modification et vide l\'état d\'avant', async () => {
    const { token, agentAdds, stocke } = setup();
    const apres = (await agentAdds()).body.change_id;
    const written = stocke();
    const res = await request(app).post(`/api/agent-changes/${apres}/validate`).set(authHeader(token));
    expect(res.status).toBe(200);
    expect(stocke()).toBe(written);
    const row = fakeSupabaseAdmin.getTable('agent_changes').find((r: any) => r.id === apres)!;
    expect(row).toMatchObject({ status: 'validated', before_data: null });
    expect((await request(app).get('/api/agent-changes/pending').set(authHeader(token))).body.change_count).toBe(0);
  });

  it('annuler remet exactement le document d\'avant', async () => {
    const { token, agentAdds, stocke } = setup();
    const avant = stocke();
    const id = (await agentAdds()).body.change_id;
    expect(stocke()).not.toBe(avant);
    const res = await request(app).post(`/api/agent-changes/${id}/revert`).set(authHeader(token));
    expect(res.status).toBe(200);
    expect(stocke()).toBe(avant);
    expect(fakeSupabaseAdmin.getTable('agent_changes').find((r: any) => r.id === id)).toMatchObject({ status: 'reverted', before_data: null });
  });

  it('refuse d\'annuler quand une personne a modifié le document depuis, sans rien écraser', async () => {
    const { token, tenantId, projectId, agentAdds, stocke } = setup();
    const id = (await agentAdds()).body.change_id;
    const saisie = JSON.stringify({ ...JSON.parse(stocke()), titre: 'Modifié à la main' });
    fakeSupabaseAdmin.getTable('dpgfs').find((r: any) => r.project_id === projectId && r.tenant_id === tenantId)!.data = saisie;
    const res = await request(app).post(`/api/agent-changes/${id}/revert`).set(authHeader(token));
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('DOC_CHANGED');
    expect(stocke()).toBe(saisie);
    expect(fakeSupabaseAdmin.getTable('agent_changes').find((r: any) => r.id === id)!.status).toBe('pending');
  });

  it('une modification déjà traitée ne se traite pas deux fois', async () => {
    const { token, agentAdds } = setup();
    const id = (await agentAdds()).body.change_id;
    await request(app).post(`/api/agent-changes/${id}/validate`).set(authHeader(token));
    expect((await request(app).post(`/api/agent-changes/${id}/revert`).set(authHeader(token))).status).toBe(409);
    expect((await request(app).post(`/api/agent-changes/${id}/validate`).set(authHeader(token))).status).toBe(409);
  });

  it('une autre personne du cabinet, ou d\'un autre cabinet, ne peut ni valider ni annuler', async () => {
    const { token: ownerToken, tenantId, agentAdds, stocke } = setup();
    const id = (await agentAdds()).body.change_id;
    const written = stocke();
    const colleague = makeUser(tenantId);
    const stranger = makeUser(makeTenant());
    for (const who of [colleague.token, stranger.token]) {
      expect((await request(app).post(`/api/agent-changes/${id}/revert`).set(authHeader(who))).status).toBe(404);
      expect((await request(app).post(`/api/agent-changes/${id}/validate`).set(authHeader(who))).status).toBe(404);
    }
    expect(stocke()).toBe(written);
    expect(fakeSupabaseAdmin.getTable('agent_changes').find((r: any) => r.id === id)!.status).toBe('pending');
    expect((await request(app).get('/api/agent-changes/pending').set(authHeader(ownerToken))).body.change_count).toBe(1);
  });

  it('sans état d\'avant conservé (document trop volumineux), on peut valider mais pas annuler', async () => {
    const { token, agentAdds } = setup();
    const id = (await agentAdds()).body.change_id;
    fakeSupabaseAdmin.getTable('agent_changes').find((r: any) => r.id === id)!.before_data = null;
    const list = await request(app).get('/api/agent-changes/pending').set(authHeader(token));
    expect(list.body.items[0].revertible).toBe(false);
    const res = await request(app).post(`/api/agent-changes/${id}/revert`).set(authHeader(token));
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('NOT_REVERTIBLE');
    expect((await request(app).post(`/api/agent-changes/${id}/validate`).set(authHeader(token))).status).toBe(200);
  });
});

describe('summarizeOperation', () => {
  it('résume l\'opération en une phrase lisible', () => {
    expect(summarizeOperation('cctp', { action: 'set_texte', lot: '5', chapitre: '3' })).toBe('CCTP : texte remplacé, lot 5, chapitre 3');
    expect(summarizeOperation('dpgf', { action: 'add_lignes', lot: '5', lignes: [{}, {}] })).toBe('DPGF : lignes ajoutées (2), lot 5');
    expect(summarizeOperation('dpgf', {})).toBe('DPGF : modifié');
  });
});
