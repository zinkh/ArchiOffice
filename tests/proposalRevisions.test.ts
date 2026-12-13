// Historique des indices d'une proposition et de son étude de faisabilité : une copie complète de l'indice quitté
// est prise AVANT le changement (refus 500 SNAPSHOT_FAILED si la copie échoue), avec un résumé des écarts ; un
// ancien indice se restaure en un nouvel indice sans rien effacer. Bout en bout sur l'application Express réelle.
import { beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { restorablePropositionPatch } from '../server/routes/proposalRevisions';
import { isMissingRevisionTable } from '../server/proposalRevisions';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';

let app: Express;
beforeAll(async () => { app = await getTestApp(); });

const revisions = (tenantId: string, proposalId: string, kind?: string) =>
  fakeSupabaseAdmin.getTable('proposal_revisions')
    .filter(r => r.tenant_id === tenantId && r.proposal_id === proposalId && (!kind || r.kind === kind));
const proposalRow = (id: string) => fakeSupabaseAdmin.getTable('proposals').find(r => r.id === id)!;

async function createProposal(token: string, extra: Record<string, unknown> = {}) {
  const res = await request(app).post('/api/proposals').set(authHeader(token))
    .send({ title: 'Villa Martin', status: 'Draft', amount: 1000, ind: 'A', ...extra });
  expect(res.status).toBe(201);
  return res.body.id as string;
}

const putProposal = (token: string, id: string, body: Record<string, unknown>) =>
  request(app).put(`/api/proposals/${id}`).set(authHeader(token)).send({ title: 'Villa Martin', status: 'Draft', ...body });

describe('indice de la proposition : copie avant changement', () => {
  it('A vers B : l\'état de l\'indice A est copié en entier avant d\'être remplacé', async () => {
    const tenantId = makeTenant(); const { token } = makeUser(tenantId);
    const id = await createProposal(token, { description: 'Maison individuelle' });
    const res = await putProposal(token, id, { ind: 'B', amount: 1500 });
    expect(res.status).toBe(200);
    const [rev] = revisions(tenantId, id, 'proposition');
    expect(rev.indice).toBe('A');
    expect(rev.reason).toBe('changement_indice');
    expect(rev.snapshot.proposal.amount).toBe(1000);
    expect(rev.snapshot.proposal.description).toBe('Maison individuelle');
    expect(rev.snapshot.proposal.tenant_id).toBeUndefined();
    expect(rev.summary).toEqual([]);
    expect(proposalRow(id).amount).toBe(1500);
  });

  it('B vers C : le résumé liste ce qui a changé depuis la copie précédente', async () => {
    const tenantId = makeTenant(); const { token } = makeUser(tenantId);
    const id = await createProposal(token);
    await putProposal(token, id, { ind: 'B', amount: 1500 });
    await putProposal(token, id, { ind: 'C', amount: 1800 });
    const copies = revisions(tenantId, id, 'proposition');
    expect(copies.map(r => r.indice)).toEqual(['A', 'B']);
    const summary = copies.find(r => r.indice === 'B')!.summary;
    expect(summary).toContainEqual({ label: 'Honoraires nets HT', before: '1000', after: '1500' });
  });

  it('un indice inchangé ne prend aucune copie (casse et espaces ignorés)', async () => {
    const tenantId = makeTenant(); const { token } = makeUser(tenantId);
    const id = await createProposal(token);
    await putProposal(token, id, { ind: 'A', amount: 1200 });
    await putProposal(token, id, { ind: ' a ', amount: 1300 });
    expect(revisions(tenantId, id)).toHaveLength(0);
    expect(proposalRow(id).amount).toBe(1300);
  });

  it('copie impossible : rien n\'est écrit (500 SNAPSHOT_FAILED)', async () => {
    const tenantId = makeTenant(); const { token } = makeUser(tenantId);
    const id = await createProposal(token);
    fakeSupabaseAdmin.breakTable('proposal_revisions');
    try {
      const res = await putProposal(token, id, { ind: 'B', amount: 9999 });
      expect(res.status).toBe(500);
      expect(res.body.code).toBe('SNAPSHOT_FAILED');
      expect(proposalRow(id).amount).toBe(1000);
      expect(proposalRow(id).ind).toBe('A');
    } finally { fakeSupabaseAdmin.unbreakTable('proposal_revisions'); }
  });
});

describe('historique : consultation et isolation', () => {
  it('liste les indices du plus récent au plus ancien, sans la copie complète', async () => {
    const tenantId = makeTenant(); const { token } = makeUser(tenantId);
    const id = await createProposal(token);
    await putProposal(token, id, { ind: 'B' });
    await putProposal(token, id, { ind: 'C' });
    const res = await request(app).get(`/api/proposals/${id}/revisions?kind=proposition`).set(authHeader(token));
    expect(res.status).toBe(200);
    expect(res.body.available).toBe(true);
    expect(res.body.revisions.map((r: any) => r.indice)).toEqual(['B', 'A']);
    // (l'émulateur ne projette pas les colonnes : la liste réelle exclut `snapshot` via LIST_COLUMNS)
    const detail = await request(app).get(`/api/proposals/${id}/revisions/${res.body.revisions[1].id}`).set(authHeader(token));
    expect(detail.status).toBe(200);
    expect(detail.body.snapshot.proposal.id).toBe(id);
  });

  it('refuse une nature inconnue', async () => {
    const tenantId = makeTenant(); const { token } = makeUser(tenantId);
    const id = await createProposal(token);
    const res = await request(app).get(`/api/proposals/${id}/revisions?kind=autre`).set(authHeader(token));
    expect(res.status).toBe(400);
  });

  it('un autre cabinet ne voit ni ne restaure rien (404, liste vide)', async () => {
    const tenantA = makeTenant(); const a = makeUser(tenantA);
    const tenantB = makeTenant(); const b = makeUser(tenantB);
    const id = await createProposal(a.token);
    await putProposal(a.token, id, { ind: 'B', amount: 1500 });
    const [rev] = revisions(tenantA, id);
    const list = await request(app).get(`/api/proposals/${id}/revisions`).set(authHeader(b.token));
    expect(list.body.revisions).toEqual([]);
    expect((await request(app).get(`/api/proposals/${id}/revisions/${rev.id}`).set(authHeader(b.token))).status).toBe(404);
    expect((await request(app).post(`/api/proposals/${id}/revisions/${rev.id}/restore`).set(authHeader(b.token))).status).toBe(404);
    expect(proposalRow(id).amount).toBe(1500);
  });

  it('le motif d\'un indice s\'enregistre et se vide', async () => {
    const tenantId = makeTenant(); const { token } = makeUser(tenantId);
    const id = await createProposal(token);
    await putProposal(token, id, { ind: 'B' });
    const [rev] = revisions(tenantId, id);
    const set = await request(app).put(`/api/proposals/${id}/revisions/${rev.id}`).set(authHeader(token)).send({ note: ' demande du MOA ' });
    expect(set.body.note).toBe('demande du MOA');
    const cleared = await request(app).put(`/api/proposals/${id}/revisions/${rev.id}`).set(authHeader(token)).send({ note: '' });
    expect(cleared.body.note).toBeNull();
    const invalid = await request(app).put(`/api/proposals/${id}/revisions/${rev.id}`).set(authHeader(token)).send({ note: 12 });
    expect(invalid.status).toBe(400);
  });
});

describe('restauration d\'un indice de la proposition', () => {
  it('rétablit le contenu de l\'ancien indice sous un NOUVEL indice, sans effacer l\'état actuel', async () => {
    const tenantId = makeTenant(); const { token } = makeUser(tenantId);
    const id = await createProposal(token, { description: 'Version A' });
    await putProposal(token, id, { ind: 'B', amount: 1500, description: 'Version B' });
    const [revA] = revisions(tenantId, id);
    const res = await request(app).post(`/api/proposals/${id}/revisions/${revA.id}/restore`).set(authHeader(token));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ restored: true, kind: 'proposition', indice: 'C' });
    const row = proposalRow(id);
    expect(row.amount).toBe(1000);
    expect(row.description).toBe('Version A');
    expect(row.ind).toBe('C');
    expect(row.status).toBe('Draft');
    const avant = revisions(tenantId, id).find(r => r.reason === 'restauration')!;
    expect(avant.indice).toBe('B');
    expect(avant.snapshot.proposal.amount).toBe(1500);
  });

  it('refuse pendant une demande de signature, et sur une proposition archivée', async () => {
    const tenantId = makeTenant(); const { token } = makeUser(tenantId);
    const id = await createProposal(token);
    await putProposal(token, id, { ind: 'B', amount: 1500 });
    const [rev] = revisions(tenantId, id);
    proposalRow(id).signature_status = 'inprogress';
    const signing = await request(app).post(`/api/proposals/${id}/revisions/${rev.id}/restore`).set(authHeader(token));
    expect(signing.status).toBe(409);
    proposalRow(id).signature_status = null;
    proposalRow(id).archived_at = '2026-12-01T10:00:00.000Z';
    const archived = await request(app).post(`/api/proposals/${id}/revisions/${rev.id}/restore`).set(authHeader(token));
    expect(archived.status).toBe(409);
    expect(proposalRow(id).amount).toBe(1500);
    expect(revisions(tenantId, id).filter(r => r.reason === 'restauration')).toHaveLength(0);
  });

  it('copie de l\'état actuel impossible : rien n\'est restauré (500 SNAPSHOT_FAILED)', async () => {
    const tenantId = makeTenant(); const { token } = makeUser(tenantId);
    const id = await createProposal(token);
    await putProposal(token, id, { ind: 'B', amount: 1500 });
    const [rev] = revisions(tenantId, id);
    // Seules les insertions échouent : la lecture de la copie à restaurer reste possible.
    const realFrom = fakeSupabaseAdmin.from.bind(fakeSupabaseAdmin);
    const spy = vi.spyOn(fakeSupabaseAdmin, 'from').mockImplementation((table: string) => {
      const builder: any = realFrom(table);
      if (table === 'proposal_revisions') {
        builder.insert = () => ({ select: () => ({ single: async () => ({ data: null, error: { code: '500', message: 'disque plein' } }) }), then: (ok: any) => ok({ data: null, error: { code: '500', message: 'disque plein' } }) });
      }
      return builder;
    });
    try {
      const res = await request(app).post(`/api/proposals/${id}/revisions/${rev.id}/restore`).set(authHeader(token));
      expect(res.status).toBe(500);
      expect(res.body.code).toBe('SNAPSHOT_FAILED');
      expect(proposalRow(id).amount).toBe(1500);
    } finally { spy.mockRestore(); }
  });
});

describe('indice de l\'étude de faisabilité', () => {
  const seedStudy = (tenantId: string, id: string) => {
    fakeSupabaseAdmin.seed('proposals', [{ id, tenant_id: tenantId, title: 'Étude', status: 'Draft', amount: 0, feasibility_indice: 'A', feasibility_issue_date: '2026-10-01' }]);
    fakeSupabaseAdmin.seed('proposal_feasibility_sections', [
      { id: `${id}-s1`, tenant_id: tenantId, proposal_id: id, title: 'Terrain', content: 'Parcelle de 400 m2', instructions: '', illustrations: [], status: 'redige', sort_order: 0 },
      { id: `${id}-s2`, tenant_id: tenantId, proposal_id: id, title: 'Urbanisme', content: 'Zone UB', instructions: '', illustrations: [], status: 'redige', sort_order: 1 },
    ]);
  };
  const putMeta = (token: string, id: string, indice: string, issueDate = '2026-12-12') =>
    request(app).put(`/api/proposals/${id}/feasibility-meta`).set(authHeader(token)).send({ indice, issueDate });

  it('A vers B : l\'étude à l\'indice A est copiée avec ses rubriques et sa date de diffusion', async () => {
    const tenantId = makeTenant(); const { token } = makeUser(tenantId);
    seedStudy(tenantId, 'f-1');
    const res = await putMeta(token, 'f-1', 'B');
    expect(res.status).toBe(200);
    const [rev] = revisions(tenantId, 'f-1', 'faisabilite');
    expect(rev.indice).toBe('A');
    expect(rev.issued_at).toBe('2026-10-01');
    expect(rev.snapshot.sections.map((s: any) => s.title)).toEqual(['Terrain', 'Urbanisme']);
    expect(rev.snapshot.meta).toEqual({ indice: 'A', issueDate: '2026-10-01' });
  });

  it('changer seulement la date de diffusion ne prend aucune copie', async () => {
    const tenantId = makeTenant(); const { token } = makeUser(tenantId);
    seedStudy(tenantId, 'f-2');
    await putMeta(token, 'f-2', 'A', '2026-11-05');
    expect(revisions(tenantId, 'f-2')).toHaveLength(0);
    expect(proposalRow('f-2').feasibility_issue_date).toBe('2026-11-05');
  });

  it('le résumé nomme les rubriques ajoutées entre deux indices', async () => {
    const tenantId = makeTenant(); const { token } = makeUser(tenantId);
    seedStudy(tenantId, 'f-3');
    await putMeta(token, 'f-3', 'B');
    const add = await request(app).post('/api/proposals/f-3/feasibility').set(authHeader(token)).send({ title: 'Servitudes', content: 'Aucune' });
    expect(add.status).toBe(201);
    await putMeta(token, 'f-3', 'C');
    const rev = revisions(tenantId, 'f-3').find(r => r.indice === 'B')!;
    expect(rev.summary).toContainEqual({ label: 'Rubrique Servitudes', before: '', after: 'ajoutée' });
  });

  it('copie impossible : l\'indice ne change pas (500 SNAPSHOT_FAILED)', async () => {
    const tenantId = makeTenant(); const { token } = makeUser(tenantId);
    seedStudy(tenantId, 'f-4');
    fakeSupabaseAdmin.breakTable('proposal_revisions');
    try {
      const res = await putMeta(token, 'f-4', 'B');
      expect(res.status).toBe(500);
      expect(res.body.code).toBe('SNAPSHOT_FAILED');
      expect(proposalRow('f-4').feasibility_indice).toBe('A');
    } finally { fakeSupabaseAdmin.unbreakTable('proposal_revisions'); }
  });

  it('restaure les rubriques de l\'ancien indice sous un nouvel indice et garde l\'état actuel', async () => {
    const tenantId = makeTenant(); const { token } = makeUser(tenantId);
    seedStudy(tenantId, 'f-5');
    await putMeta(token, 'f-5', 'B');
    await request(app).post('/api/proposals/f-5/feasibility').set(authHeader(token)).send({ title: 'Servitudes', content: 'Aucune' });
    const [revA] = revisions(tenantId, 'f-5', 'faisabilite');
    const res = await request(app).post(`/api/proposals/f-5/revisions/${revA.id}/restore`).set(authHeader(token));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ restored: true, kind: 'faisabilite', indice: 'C' });
    const titles = fakeSupabaseAdmin.getTable('proposal_feasibility_sections')
      .filter(s => s.proposal_id === 'f-5').map(s => s.title).sort();
    expect(titles).toEqual(['Terrain', 'Urbanisme']);
    expect(proposalRow('f-5').feasibility_indice).toBe('C');
    const avant = revisions(tenantId, 'f-5', 'faisabilite').find(r => r.reason === 'restauration')!;
    expect(avant.indice).toBe('B');
    expect(avant.snapshot.sections.map((s: any) => s.title)).toContain('Servitudes');
  });
});

describe('fonctions pures', () => {
  it('une restauration ne réécrit jamais l\'identité, le statut, le suivi ni la signature', () => {
    const patch = restorablePropositionPatch({
      id: 'p', tenant_id: 't', status: 'Accepted', ind: 'A', signature_status: 'completed', archived_at: 'x',
      title: 'Villa', amount: 10, fee_distribution: '{}',
    });
    expect(patch).toEqual({ title: 'Villa', amount: 10, fee_distribution: '{}' });
  });

  it('reconnaît une table d\'historique absente (instance non migrée)', () => {
    expect(isMissingRevisionTable({ code: '42P01' })).toBe(true);
    expect(isMissingRevisionTable({ code: 'PGRST205' })).toBe(true);
    expect(isMissingRevisionTable({ message: 'relation "proposal_revisions" does not exist' })).toBe(true);
    expect(isMissingRevisionTable({ code: '42703', message: 'column foo' })).toBe(false);
  });
});
