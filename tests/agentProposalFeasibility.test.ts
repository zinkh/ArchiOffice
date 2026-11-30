// manage_proposal_feasibility : lecture et écriture de l'étude de faisabilité d'une proposition
// par les agents et le MCP (packages/archioffice-agents/src/server/proposalFeasibilityTool.ts).
// L'outil n'est qu'un client des routes /api/proposals/:id/feasibility, simulées ici.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildAgentTools, executeAgentAction } from '../packages/archioffice-agents/src/server/tools';
import { capabilitiesFromAgent } from '../packages/archioffice-agents/src/types';

const NO_CAPS = { action_scopes: [] as string[], web_fetch_enabled: false, mail_enabled: false, mail_send_enabled: false, geo_enabled: false, docs_read_enabled: false };
const caps = (scopes: string[] = ['proposals']) => capabilitiesFromAgent({ ...NO_CAPS, action_scopes: scopes });
const auth = { authorization: 'Bearer x' };

const SECTIONS = [
  { id: 's1', title: 'Terrain', content: 'Parcelle plane de 450 m2.', instructions: '', status: 'redige', illustrations: [{ id: 'i1' }] },
  { id: 's2', title: 'Urbanisme', content: '', instructions: 'Voir PLU', status: 'a_rediger', illustrations: [] },
];

function stub(sections: any[] = SECTIONS) {
  const fetchMock = vi.fn(async (url: string, init?: any) => {
    const method = init?.method || 'GET';
    let json: any = {};
    if (url.endsWith('/api/proposals')) json = [{ id: 'p1', title: 'Maison Martin', feasibility_indice: 'B', feasibility_issue_date: '2026-11-30' }];
    else if (url.endsWith('/feasibility') && method === 'GET') json = sections;
    else if (url.endsWith('/feasibility') && method === 'POST') json = { id: 'new', ...JSON.parse(init.body), status: 'redige', illustrations: [] };
    else if (url.endsWith('/feasibility-meta')) json = { feasibility_indice: JSON.parse(init.body).indice || null, feasibility_issue_date: JSON.parse(init.body).issueDate || null };
    else json = { success: true };
    return { ok: true, status: 200, json: async () => json };
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}
const run = (args: any, scopes?: string[]) => executeAgentAction('http://localhost', auth, caps(scopes), { name: 'manage_proposal_feasibility', args }) as Promise<{ response: any }>;
const calls = (m: ReturnType<typeof stub>, method: string) => m.mock.calls.filter(c => (c[1]?.method || 'GET') === method);

describe("faisabilité d'une proposition (manage_proposal_feasibility)", () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it("n'est proposé qu'avec le scope proposals, et exposé au MCP", async () => {
    expect(buildAgentTools(caps()).map(t => t.name)).toContain('manage_proposal_feasibility');
    expect(buildAgentTools(caps(['contacts'])).map(t => t.name)).not.toContain('manage_proposal_feasibility');
    const { MCP_TOOL_NAMES } = await import('../packages/archioffice-agents/src/server/mcp/tools');
    expect(MCP_TOOL_NAMES).toContain('manage_proposal_feasibility');
    expect((await run({ proposal_id: 'p1', action: 'list' }, ['contacts'])).response.error).toContain('pas activé');
  });

  it('liste les rubriques avec indice et date', async () => {
    stub();
    const { response } = await run({ proposal_id: 'p1', action: 'list' });
    expect(response).toMatchObject({ indice: 'B', date_diffusion: '2026-11-30', proposition: 'Maison Martin' });
    expect(response.rubriques).toMatchObject([{ titre: 'Terrain', etat: 'rédigée', extraits_de_cartes: 1 }, { titre: 'Urbanisme', etat: 'à rédiger' }]);
  });

  it('lit une rubrique par son titre, sans tenir compte de la casse', async () => {
    stub();
    const { response } = await run({ proposal_id: 'p1', action: 'read', title: 'terrain' });
    expect(response.content).toBe('Parcelle plane de 450 m2.');
    expect((await run({ proposal_id: 'p1', action: 'read', title: 'inconnue' })).response.error).toContain('aucune rubrique');
  });

  it('ajoute une rubrique et refuse un titre déjà présent', async () => {
    const m = stub();
    const ok = await run({ proposal_id: 'p1', action: 'add', title: 'Risques', content: 'Argiles : à vérifier.' });
    expect(ok.response.success).toBe(true);
    expect(JSON.parse(calls(m, 'POST')[0][1].body)).toMatchObject({ title: 'Risques', content: 'Argiles : à vérifier.' });
    const dup = await run({ proposal_id: 'p1', action: 'add', title: ' URBANISME ' });
    expect(dup.response.error).toContain('déjà ce titre');
    expect(calls(m, 'POST')).toHaveLength(1);
  });

  it("complète une rubrique vide sans confirmation, mais confirme avant d'écraser un texte rédigé", async () => {
    const m = stub();
    const vide = await run({ proposal_id: 'p1', action: 'update', section_id: 's2', content: 'Zone UB.' });
    expect(vide.response).toMatchObject({ success: true, mise_a_jour: { etat: 'rédigée' } });
    expect(calls(m, 'PUT')).toHaveLength(1);

    const first = await run({ proposal_id: 'p1', action: 'update', section_id: 's1', content: 'Nouveau texte' });
    expect(first.response.needs_confirmation).toBe(true);
    expect(calls(m, 'PUT')).toHaveLength(1);
    const second = await run({ proposal_id: 'p1', action: 'update', section_id: 's1', content: 'Nouveau texte', confirm: true });
    expect(second.response.success).toBe(true);
    expect(calls(m, 'PUT')).toHaveLength(2);
  });

  it('retire en deux temps', async () => {
    const m = stub();
    expect((await run({ proposal_id: 'p1', action: 'remove', section_id: 's1' })).response.needs_confirmation).toBe(true);
    expect(calls(m, 'DELETE')).toHaveLength(0);
    expect((await run({ proposal_id: 'p1', action: 'remove', section_id: 's1', confirm: true })).response.success).toBe(true);
    expect(calls(m, 'DELETE')).toHaveLength(1);
  });

  it('réordonne en gardant les rubriques non citées à la suite, et refuse un identifiant inconnu', async () => {
    const m = stub();
    const ok = await run({ proposal_id: 'p1', action: 'reorder', section_ids: ['s2'] });
    expect(ok.response.rubriques.map((r: any) => r.id)).toEqual(['s2', 's1']);
    expect(JSON.parse(calls(m, 'PUT')[0][1].body).ids).toEqual(['s2', 's1']);
    expect((await run({ proposal_id: 'p1', action: 'reorder', section_ids: ['zzz'] })).response.inconnus).toEqual(['zzz']);
  });

  it("règle l'indice et la date, en conservant la valeur non fournie", async () => {
    const m = stub();
    const r = await run({ proposal_id: 'p1', action: 'set_meta', indice: 'C' });
    expect(r.response).toMatchObject({ success: true, indice: 'C' });
    expect(JSON.parse(calls(m, 'PUT')[0][1].body)).toEqual({ indice: 'C', issueDate: '2026-11-30' });
    expect((await run({ proposal_id: 'p1', action: 'set_meta', date_diffusion: '30/11/2026' })).response.error).toContain('YYYY-MM-DD');
    expect((await run({ proposal_id: 'p1', action: 'set_meta', indice: 'ABCDE' })).response.error).toContain('4 caractères');
  });
});
