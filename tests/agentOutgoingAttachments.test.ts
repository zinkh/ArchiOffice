// Pièces jointes des outils de brouillon (create_draft, update_draft) et de faisabilité
// (manage_proposal_feasibility : list_attachments, attach, detach). Les routes de l'application
// sont simulées : on vérifie ce que les outils envoient et ce qu'ils refusent.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { executeAgentAction } from '../packages/archioffice-agents/src/server/tools';
import { capabilitiesFromAgent } from '../packages/archioffice-agents/src/types';

const BASE = { action_scopes: [] as string[], web_fetch_enabled: false, mail_enabled: true, mail_send_enabled: false, geo_enabled: false, docs_read_enabled: false };
const auth = { authorization: 'Bearer x' };
const mailCaps = () => capabilitiesFromAgent({ ...BASE });
const propCaps = () => capabilitiesFromAgent({ ...BASE, mail_enabled: false, action_scopes: ['proposals'] });

const PLAN = { id: 'd1', name: 'Plan RDC.pdf', mime_type: 'application/pdf', size_bytes: 5, file_url: 'u/plan', uploaded_at: '2026-12-01' };
const NOTICE = { id: 'd2', name: 'Notice.docx', mime_type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', size_bytes: 3, file_url: 'u/notice', uploaded_at: '2026-12-02' };
const DOCS: Record<string, any> = { d1: PLAN, d2: NOTICE };
const SECTIONS = [
  { id: 's1', title: 'Terrain', content: '', instructions: '', status: 'a_rediger', illustrations: [], attachment_ids: ['d1'] },
  { id: 's2', title: 'Urbanisme', content: '', instructions: '', status: 'a_rediger', illustrations: [], attachment_ids: [] },
];

interface Opts { draftAttachments?: any[]; provider?: 'google' | 'microsoft' | 'infomaniak'; proposalDocs?: any[]; sections?: any[] }

function stub(opts: Opts = {}) {
  const fetchMock = vi.fn(async (url: string, init?: any) => {
    const method = init?.method || 'GET';
    const ok = (json: any) => ({ ok: true, status: 200, json: async () => json });
    if (url.endsWith('/api/mail/accounts')) return ok([{ id: 'acc1', provider: opts.provider || 'google', authType: 'oauth', email: 'contact@aazs.fr', displayName: null, isDefault: true, hasSmtp: false }]);
    const docById = url.match(/\/api\/documents\?id=(\w+)/);
    if (docById) return ok(DOCS[docById[1]] ? [DOCS[docById[1]]] : []);
    if (url.includes('/api/storage/signed-url')) {
      const f = decodeURIComponent(url.split('url=')[1]);
      return ok({ url: `/files/${f}` });
    }
    if (url.includes('/files/')) return { ok: true, status: 200, arrayBuffer: async () => new TextEncoder().encode('abc').buffer };
    if (url.includes('/api/documents?resource_type=proposals')) return ok(opts.proposalDocs ?? []);
    if (url.endsWith('/feasibility') && method === 'GET') return ok(opts.sections ?? SECTIONS);
    if (url.match(/\/feasibility\/\w+$/) && method === 'PUT') return ok({ success: true });
    if (url.endsWith('/api/documents') && method === 'POST') return ok({ id: 'new-doc', size_bytes: 3, uploaded_at: '2026-12-17' });
    if (url.match(/\/api\/documents\/\w+$/) && method === 'DELETE') return ok({ success: true });
    if (url.match(/\/api\/mail\/drafts\/dr1/) && method === 'GET') return ok({ id: 'dr1', to: 'a@b.fr', cc: '', subject: 'Objet', text: 'Corps', attachments: opts.draftAttachments ?? [] });
    if (url.endsWith('/api/mail/drafts') && method === 'POST') return ok({ success: true, id: 'dr2' });
    if (url.match(/\/api\/mail\/drafts\/dr1/) && method === 'PUT') return ok({ success: true, id: 'dr1' });
    return ok({});
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}
const runMail = (name: string, args: any) => executeAgentAction('http://localhost', auth, mailCaps(), { name, args }) as Promise<{ response: any }>;
const runProp = (args: any) => executeAgentAction('http://localhost', auth, propCaps(), { name: 'manage_proposal_feasibility', args }) as Promise<{ response: any }>;
const sent = (m: ReturnType<typeof stub>, method: string, suffix: string) => m.mock.calls.find(c => (c[1]?.method || 'GET') === method && String(c[0]).endsWith(suffix));

describe('create_draft avec pièces jointes', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('relit les documents de la GED et les envoie en base64', async () => {
    const m = stub();
    const { response } = await runMail('create_draft', { to: 'a@b.fr', subject: 'Plans', body: 'Bonjour', document_ids: ['d1', 'd2'] });
    expect(response.success).toBe(true);
    expect(response.pieces_jointes).toEqual(['Plan RDC.pdf', 'Notice.docx']);
    const body = JSON.parse(sent(m, 'POST', '/api/mail/drafts')![1].body);
    expect(body.attachments).toHaveLength(2);
    expect(body.attachments[0]).toMatchObject({ filename: 'Plan RDC.pdf', contentType: 'application/pdf', encoding: 'base64', content: Buffer.from('abc').toString('base64') });
  });

  it('refuse tout le brouillon si un document est introuvable', async () => {
    const m = stub();
    const { response } = await runMail('create_draft', { to: 'a@b.fr', subject: 'Plans', body: 'Bonjour', document_ids: ['d1', 'zz'] });
    expect(response.error).toContain('introuvable');
    expect(sent(m, 'POST', '/api/mail/drafts')).toBeUndefined();
  });

  it('refuse une liste mal formée et plus de 20 pièces', async () => {
    stub();
    expect((await runMail('create_draft', { to: 'a@b.fr', subject: 'S', body: 'B', document_ids: 'd1' })).response.error).toContain('liste');
    const many = Array.from({ length: 21 }, (_, i) => `x${i}`);
    expect((await runMail('create_draft', { to: 'a@b.fr', subject: 'S', body: 'B', document_ids: many })).response.error).toContain('20');
  });

  it("n'envoie aucune pièce jointe quand document_ids est absent", async () => {
    const m = stub();
    await runMail('create_draft', { to: 'a@b.fr', subject: 'S', body: 'B' });
    expect(JSON.parse(sent(m, 'POST', '/api/mail/drafts')![1].body).attachments).toBeUndefined();
  });
});

describe('update_draft et pièces jointes', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('remplace les pièces jointes par le chemin de remplacement (POST + replaces_id)', async () => {
    const m = stub();
    const { response } = await runMail('update_draft', { id: 'dr1', document_ids: ['d2'] });
    expect(response.success).toBe(true);
    expect(response.apres.pieces_jointes).toEqual(['Notice.docx']);
    const body = JSON.parse(sent(m, 'POST', '/api/mail/drafts')![1].body);
    expect(body).toMatchObject({ replaces_id: 'dr1', to: 'a@b.fr', subject: 'Objet', text: 'Corps' });
    expect(body.attachments).toHaveLength(1);
    expect(sent(m, 'PUT', '/api/mail/drafts/dr1')).toBeUndefined();
  });

  it('une liste vide retire toutes les pièces jointes', async () => {
    const m = stub({ draftAttachments: [{ filename: 'Ancien.pdf' }] });
    const { response } = await runMail('update_draft', { id: 'dr1', document_ids: [] });
    expect(response.success).toBe(true);
    expect(JSON.parse(sent(m, 'POST', '/api/mail/drafts')![1].body).attachments).toEqual([]);
  });

  it('refuse de corriger un destinataire sur Gmail si cela effacerait les pièces jointes', async () => {
    const m = stub({ draftAttachments: [{ filename: 'Plan.pdf' }] });
    const { response } = await runMail('update_draft', { id: 'dr1', to: 'c@d.fr' });
    expect(response.error).toContain('Plan.pdf');
    expect(response.error).toContain('document_ids');
    expect(sent(m, 'PUT', '/api/mail/drafts/dr1')).toBeUndefined();
  });

  it('laisse passer la même correction sur Outlook (PATCH conserve les pièces) et sur un brouillon sans pièce', async () => {
    const outlook = stub({ provider: 'microsoft', draftAttachments: [{ filename: 'Plan.pdf' }] });
    expect((await runMail('update_draft', { id: 'dr1', to: 'c@d.fr' })).response.success).toBe(true);
    expect(sent(outlook, 'PUT', '/api/mail/drafts/dr1')).toBeDefined();
    vi.unstubAllGlobals();
    const plain = stub({ draftAttachments: [] });
    expect((await runMail('update_draft', { id: 'dr1', subject: 'Nouveau' })).response.success).toBe(true);
    expect(sent(plain, 'PUT', '/api/mail/drafts/dr1')).toBeDefined();
  });
});

describe('manage_proposal_feasibility : pièces jointes', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('liste les pièces jointes de la proposition', async () => {
    stub({ proposalDocs: [PLAN] });
    const { response } = await runProp({ proposal_id: 'p1', action: 'list_attachments' });
    expect(response).toMatchObject({ count: 1, pieces_jointes: [{ id: 'd1', file_name: 'Plan RDC.pdf' }] });
  });

  it('joint un document de la GED à la proposition (copie sur resource proposals)', async () => {
    const m = stub();
    const { response } = await runProp({ proposal_id: 'p1', action: 'attach', document_id: 'd1' });
    expect(response.success).toBe(true);
    const post = sent(m, 'POST', '/api/documents')!;
    const form = post[1].body as FormData;
    expect(form.get('resource_type')).toBe('proposals');
    expect(form.get('resource_id')).toBe('p1');
    expect(form.get('category')).toBe('Étude de faisabilité');
    expect(form.get('name')).toBe('Plan RDC.pdf');
  });

  it('rejouer attach ne double pas la pièce, et un document inconnu est refusé', async () => {
    const m = stub({ proposalDocs: [{ ...PLAN, id: 'copy1' }] });
    const again = await runProp({ proposal_id: 'p1', action: 'attach', document_id: 'd1' });
    expect(again.response.deja_jointe).toMatchObject({ id: 'copy1' });
    expect(sent(m, 'POST', '/api/documents')).toBeUndefined();
    expect((await runProp({ proposal_id: 'p1', action: 'attach', document_id: 'zz' })).response.error).toContain('introuvable');
    expect((await runProp({ proposal_id: 'p1', action: 'attach' })).response.error).toContain('document_id');
  });

  it('list_attachments indique la rubrique de chaque pièce', async () => {
    stub({ proposalDocs: [PLAN, NOTICE] });
    const { response } = await runProp({ proposal_id: 'p1', action: 'list_attachments' });
    expect(response.pieces_jointes).toMatchObject([
      { id: 'd1', rubrique: { id: 's1', titre: 'Terrain' } },
      { id: 'd2', rubrique: null },
    ]);
  });

  it('attach avec une rubrique joint le document puis le range dans cette rubrique', async () => {
    const m = stub();
    const { response } = await runProp({ proposal_id: 'p1', action: 'attach', document_id: 'd2', title: 'urbanisme' });
    expect(response.success).toBe(true);
    expect(response.rubrique).toMatchObject({ id: 's2', titre: 'Urbanisme' });
    expect(sent(m, 'POST', '/api/documents')).toBeDefined();
    const put = sent(m, 'PUT', '/feasibility/s2')!;
    expect(JSON.parse(put[1].body)).toEqual({ attachment_ids: ['new-doc'] });
  });

  it("attach refuse une rubrique inconnue avant tout dépôt", async () => {
    const m = stub();
    const { response } = await runProp({ proposal_id: 'p1', action: 'attach', document_id: 'd2', title: 'Inconnue' });
    expect(response.error).toContain('aucune rubrique');
    expect(sent(m, 'POST', '/api/documents')).toBeUndefined();
  });

  it('range une pièce déjà jointe, sans doubler celles de la rubrique, et dit d\'où elle vient', async () => {
    const m = stub({ proposalDocs: [PLAN, NOTICE] });
    const { response } = await runProp({ proposal_id: 'p1', action: 'file_attachment', attachment_id: 'd1', section_id: 's2' });
    expect(response.success).toBe(true);
    expect(response.deplacee_depuis).toBe('Terrain');
    expect(JSON.parse(sent(m, 'PUT', '/feasibility/s2')![1].body)).toEqual({ attachment_ids: ['d1'] });
    const again = await runProp({ proposal_id: 'p1', action: 'file_attachment', attachment_id: 'd1', section_id: 's1' });
    expect(again.response.deja_rangee).toBeDefined();
    expect((await runProp({ proposal_id: 'p1', action: 'file_attachment', attachment_id: 'nope', section_id: 's1' })).response.error).toContain('introuvable');
    expect((await runProp({ proposal_id: 'p1', action: 'file_attachment', attachment_id: 'd2' })).response.error).toContain('section_id ou title');
  });

  it('unfile_attachment sort la pièce de sa rubrique sans la retirer de la proposition', async () => {
    const m = stub({ proposalDocs: [PLAN, NOTICE] });
    const { response } = await runProp({ proposal_id: 'p1', action: 'unfile_attachment', attachment_id: 'd1' });
    expect(response.sortie_de_rubrique).toBe('Terrain');
    expect(JSON.parse(sent(m, 'PUT', '/feasibility/s1')![1].body)).toEqual({ attachment_ids: [] });
    expect(sent(m, 'DELETE', '/api/documents/d1')).toBeUndefined();
    const none = await runProp({ proposal_id: 'p1', action: 'unfile_attachment', attachment_id: 'd2' });
    expect(none.response.deja_hors_rubrique).toBeDefined();
  });

  it('read rend les pièces rangées dans la rubrique, et list leur nombre', async () => {
    stub({ proposalDocs: [PLAN, NOTICE] });
    const read = await runProp({ proposal_id: 'p1', action: 'read', title: 'Terrain' });
    expect(read.response.pieces_jointes).toMatchObject([{ id: 'd1', file_name: 'Plan RDC.pdf' }]);
  });

  it('retire une pièce jointe seulement après confirmation', async () => {
    const m = stub({ proposalDocs: [PLAN] });
    const first = await runProp({ proposal_id: 'p1', action: 'detach', attachment_id: 'd1' });
    expect(first.response.needs_confirmation).toBe(true);
    expect(sent(m, 'DELETE', '/api/documents/d1')).toBeUndefined();
    const done = await runProp({ proposal_id: 'p1', action: 'detach', attachment_id: 'd1', confirm: true });
    expect(done.response.success).toBe(true);
    expect(sent(m, 'DELETE', '/api/documents/d1')).toBeDefined();
    expect((await runProp({ proposal_id: 'p1', action: 'detach', attachment_id: 'nope', confirm: true })).response.error).toContain('introuvable');
  });
});
