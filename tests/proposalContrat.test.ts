// Contrat créé à l'acceptation d'une proposition : toujours en marché privé, jamais tout seul en
// marché public, avec les sous-traitants séparés des cotraitants.
import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';

let app: Express;
beforeAll(async () => { app = await getTestApp(); });

const fee = JSON.stringify({ missions: [
  { id: 'aps', name: 'APS', category: 'Mission base', amount: 1000, percentages: { architect: 50, 'c-bet': 30, 'c-metreur': 20 } },
] });

function preparer(proposal: Record<string, unknown> = {}) {
  const tenantId = makeTenant();
  const { token } = makeUser(tenantId);
  const id = crypto.randomUUID();
  fakeSupabaseAdmin.seed('contacts', [
    { id: 'c-bet', tenant_id: tenantId, company_name: 'BET Structure' },
    { id: 'c-metreur', tenant_id: tenantId, first_name: 'Alex', last_name: 'Martin' },
  ]);
  fakeSupabaseAdmin.seed('proposals', [{ id, tenant_id: tenantId, title: 'École', status: 'Sent', amount: 1000, ...proposal }]);
  const accepter = (corps: Record<string, unknown> = {}) => request(app).put(`/api/proposals/${id}`).set(authHeader(token))
    .send({ title: 'École', status: 'Accepted', amount: 1000, ...corps });
  const creer = () => request(app).post(`/api/proposals/${id}/contrat`).set(authHeader(token));
  const table = (nom: string) => fakeSupabaseAdmin.getTable(nom).filter(r => r.tenant_id === tenantId);
  return { id, token, accepter, creer, table };
}

describe('contrat à l\'acceptation', () => {
  it('crée un contrat brouillon même sans répartition d\'honoraires', async () => {
    const p = preparer();
    const res = await p.accepter();
    expect(res.status).toBe(200);
    const [contrat] = p.table('contrats_moe');
    expect(contrat).toMatchObject({ status: 'Brouillon', type_moa: 'prive', montant_honoraires: 1000, intitule_projet: 'École' });
    expect((contrat.missions_list as any[]).filter(m => m.incluse).reduce((s, m) => s + m.pct, 0)).toBe(100);
    expect(res.body.acceptance).toEqual({ project_id: contrat.project_id, type_moa: 'prive', contrat_id: contrat.id });
  });

  it('sépare cotraitants et sous-traitants, et laisse à l\'agence la part qu\'elle leur règle', async () => {
    const p = preparer();
    await p.accepter({ fee_distribution: fee, type_moa: 'copropriete', specialties_list: [
      { specialty_name: 'Structure', contact_id: 'c-bet' },
      { specialty_name: 'Économie', contact_id: 'c-metreur', role: 'sous_traitant' },
    ] });
    const [contrat] = p.table('contrats_moe');
    expect(contrat.type_moa).toBe('copropriete');
    expect(contrat.cotraitants).toEqual([expect.objectContaining({ contact_name: 'BET Structure', montant_honoraires: 300, parts_missions: { aps: 30 } })]);
    expect(contrat.sous_traitants).toEqual([expect.objectContaining({ contact_name: 'Alex Martin', montant: 200, payeur: 'agence' })]);
    expect((contrat.missions_list as any[])[0].part_agence).toBe(70);
    expect(p.table('project_cotraitants').map(c => c.contact_id)).toEqual(['c-bet']);
    expect(p.table('project_stakeholders')).toEqual([expect.objectContaining({ name: 'Alex Martin', role: 'Sous-traitant, Économie' })]);
    expect(p.table('proposal_specialties').map(s => s.role)).toEqual(['cotraitant', 'sous_traitant']);
  });

  it('enregistre les dates, les délais et les informations de la proposition', async () => {
    const p = preparer({ reference: 'DEVIS-2026-028' });
    await p.accepter({ reference: 'DEVIS-2026-028', fee_distribution: fee, description: 'Programme', planning: JSON.stringify({ dateDebut: '2027-01-04', items: { aps: { duree: 45 } }, custom: [] }) });
    const [contrat] = p.table('contrats_moe');
    expect(contrat).toMatchObject({ numero: 'MOE-2026-028', date_debut: '2027-01-04', date_fin: '2027-02-17', delai_execution: 45 });
    expect(contrat.details).toMatchObject({ proposition_id: p.id, programme: 'Programme' });
  });

  it('ne crée aucun contrat pour un marché public, puis le crée une seule fois sur demande', async () => {
    const p = preparer({ type_moa: 'public' });
    const res = await p.accepter();
    expect(res.body.acceptance).toMatchObject({ type_moa: 'public', contrat_id: null });
    expect(p.table('contrats_moe')).toHaveLength(0);
    expect(p.table('projects')[0].is_public_client).toBe(true);

    const cree = await p.creer();
    expect(cree.status).toBe(201);
    expect(p.table('contrats_moe')[0]).toMatchObject({ id: cree.body.contrat_id, type_moa: 'public', project_id: p.table('projects')[0].id });
    const encore = await p.creer();
    expect(encore.status).toBe(409);
    expect(encore.body).toMatchObject({ code: 'CONTRAT_EXISTS', contrat_id: cree.body.contrat_id });
    expect(p.table('contrats_moe')).toHaveLength(1);
  });

  it('refuse le contrat d\'une proposition non acceptée ou d\'un autre cabinet', async () => {
    const p = preparer();
    expect((await p.creer()).status).toBe(409);
    const autre = preparer();
    const res = await request(app).post(`/api/proposals/${p.id}/contrat`).set(authHeader(autre.token));
    expect(res.status).toBe(404);
  });

  it('refuse un type de maître d\'ouvrage ou un rôle inconnu', async () => {
    const p = preparer();
    expect((await p.accepter({ type_moa: 'etat' })).status).toBe(400);
    expect((await p.accepter({ specialties_list: [{ specialty_name: 'X', role: 'associe' }] })).status).toBe(400);
  });
});

describe('réglage des marchés publics', () => {
  it('accepte demander ou importer, refuse le reste', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    const put = (contratMarchePublic: string) => request(app).put('/api/settings').set(authHeader(token)).send({ contratMarchePublic });
    expect((await put('jamais')).status).toBe(400);
    expect((await put('importer')).status).toBe(200);
  });
});
