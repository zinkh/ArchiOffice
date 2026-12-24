// manage_fee_distribution : répartition des honoraires d'une proposition par mission et par tranche,
// écrite par les agents et le MCP (packages/archioffice-agents/src/server/feeDistributionTool.ts).
// L'outil n'est qu'un client de GET /api/proposals et PUT /api/proposals/:id, simulés ici.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildAgentTools, executeAgentAction } from '../packages/archioffice-agents/src/server/tools';
import { capabilitiesFromAgent } from '../packages/archioffice-agents/src/types';

const NO_CAPS = { action_scopes: [] as string[], web_fetch_enabled: false, mail_enabled: false, mail_send_enabled: false, geo_enabled: false, docs_read_enabled: false };
const caps = (scopes: string[] = ['proposals']) => capabilitiesFromAgent({ ...NO_CAPS, action_scopes: scopes });
const auth = { authorization: 'Bearer x' };

const SPECIALTIES = [{ id: 'sp1', specialty_name: 'Structure', contact_id: 'c-bet' }];
const CONTACTS = [{ id: 'c-bet', company_name: 'BET Structure Lorraine' }];
const DISTRIB = {
  missions: [
    { id: 'esquisse', name: 'Esquisse', category: 'Mission base', amount: 1000, percentages: { architect: 70, 'c-bet': 30 } },
    { id: 'aps', name: 'A.P.S.', category: 'Mission base', amount: 0, percentages: { architect: 100 } },
  ],
};

function stub(fee: any = DISTRIB, amount = 5000) {
  const fetchMock = vi.fn(async (url: string, init?: any) => {
    const method = init?.method || 'GET';
    let json: any = {};
    if (url.endsWith('/api/proposals')) {
      json = [{ id: 'p1', title: 'Maison Martin', amount, specialties_list: SPECIALTIES, fee_distribution: fee === null ? null : (typeof fee === 'string' ? fee : JSON.stringify(fee)) }];
    } else if (url.endsWith('/api/contacts')) json = CONTACTS;
    else if (method === 'PUT') json = { success: true };
    return { ok: true, status: 200, json: async () => json };
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}
const run = (args: any, scopes?: string[]) => executeAgentAction('http://localhost', auth, caps(scopes), { name: 'manage_fee_distribution', args }) as Promise<{ response: any }>;
const puts = (m: ReturnType<typeof stub>) => m.mock.calls.filter(c => c[1]?.method === 'PUT');
const written = (m: ReturnType<typeof stub>) => { const [, init] = puts(m)[0]; return JSON.parse(init.body); };

describe('répartition des honoraires (manage_fee_distribution)', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it("n'est proposé qu'avec le scope proposals, et exposé au MCP", async () => {
    expect(buildAgentTools(caps()).map(t => t.name)).toContain('manage_fee_distribution');
    expect(buildAgentTools(caps(['contacts'])).map(t => t.name)).not.toContain('manage_fee_distribution');
    const { MCP_TOOL_NAMES } = await import('../packages/archioffice-agents/src/server/mcp/tools');
    expect(MCP_TOOL_NAMES).toContain('manage_fee_distribution');
    expect((await run({ proposal_id: 'p1', action: 'list' }, ['contacts'])).response.error).toContain('pas activé');
  });

  it('liste les missions, les parts et l\'écart avec les honoraires du devis', async () => {
    stub();
    const { response } = await run({ proposal_id: 'p1', action: 'list' });
    expect(response.totaux.global).toBe(1000);
    expect(response.ecart_avec_honoraires).toBe(-4000);
    expect(response.missions[0].repartition).toMatchObject([{ cle: 'architect', pct: 70, montant_ht: 700 }, { cle: 'c-bet', pct: 30, montant_ht: 300 }]);
  });

  it('crée les tranches : toutes les missions passent dans la ferme, les spécialités sont renvoyées', async () => {
    const m = stub();
    const { response } = await run({ proposal_id: 'p1', action: 'set_tranches', tranches: [
      { label: 'Tranche ferme', type: 'ferme' }, { label: 'Tranche conditionnelle 1', type: 'conditionnelle', condition: 'Accord du maître d\'ouvrage' },
    ], contrat_tranches: 'ferme' });
    expect(response.ok).toBe(true);
    const body = written(m);
    expect(body.specialties_list).toEqual([{ id: 'sp1', specialty_name: 'Structure', contact_id: 'c-bet' }]);
    const data = JSON.parse(body.fee_distribution);
    expect(data.tranches).toHaveLength(2);
    expect(data.tranches[1]).toMatchObject({ type: 'conditionnelle', condition: 'Accord du maître d\'ouvrage' });
    expect(data.contrat_tranches).toBe('ferme');
    expect(new Set(data.missions.map((x: any) => x.tranche_id))).toEqual(new Set([data.tranches[0].id]));
  });

  it('refuse une liste sans tranche ferme, sans rien écrire', async () => {
    const m = stub();
    const { response } = await run({ proposal_id: 'p1', action: 'set_tranches', tranches: [{ label: 'Option', type: 'conditionnelle' }] });
    expect(response.error).toContain('tranche ferme');
    expect(puts(m)).toHaveLength(0);
  });

  it('chiffre une mission, répartit les parts et refuse une somme différente de 100', async () => {
    const m = stub();
    const ok = await run({ proposal_id: 'p1', action: 'set_missions', missions: [{ nom: 'A.P.S.', montant: 1200, repartition: [{ intervenant: 'architecte', pct: 80 }, { intervenant: 'BET Structure Lorraine', pct: 20 }] }] });
    expect(ok.response.ok).toBe(true);
    expect(JSON.parse(written(m).fee_distribution).missions[1]).toMatchObject({ amount: 1200, percentages: { architect: 80, 'c-bet': 20 } });
    const m2 = stub();
    const ko = await run({ proposal_id: 'p1', action: 'set_missions', missions: [{ nom: 'A.P.S.', repartition: [{ intervenant: 'architecte', pct: 80 }] }] });
    expect(ko.response.error).toContain('au lieu de 100');
    expect(puts(m2)).toHaveLength(0);
  });

  it('refuse un intervenant qui n\'est pas dans la proposition', async () => {
    const m = stub();
    const { response } = await run({ proposal_id: 'p1', action: 'set_missions', missions: [{ nom: 'A.P.S.', repartition: [{ intervenant: 'Inconnu SARL', pct: 100 }] }] });
    expect(response.error).toContain("n'est pas un intervenant");
    expect(puts(m)).toHaveLength(0);
  });

  it('demande confirmation avant de modifier un montant déjà renseigné', async () => {
    const m = stub();
    const first = await run({ proposal_id: 'p1', action: 'set_missions', missions: [{ nom: 'Esquisse', montant: 1500 }] });
    expect(first.response.needs_confirmation).toBe(true);
    expect(puts(m)).toHaveLength(0);
    const second = await run({ proposal_id: 'p1', action: 'set_missions', missions: [{ nom: 'Esquisse', montant: 1500 }], confirm: true });
    expect(second.response.ok).toBe(true);
    expect(JSON.parse(written(m).fee_distribution).missions[0].amount).toBe(1500);
  });

  it('répartit une mission sur une tranche conditionnelle par une copie', async () => {
    const withTranches = { ...DISTRIB, tranches: [{ id: 'tf', label: 'Tranche ferme', type: 'ferme' }, { id: 'tc', label: 'Tranche conditionnelle 1', type: 'conditionnelle', condition: '' }], missions: DISTRIB.missions.map(x => ({ ...x, tranche_id: 'tf' })) };
    const m = stub(withTranches);
    const { response } = await run({ proposal_id: 'p1', action: 'set_missions', missions: [{ nom: 'Esquisse', tranche: 'Tranche conditionnelle 1', copie: true, montant: 400 }] });
    expect(response.ok).toBe(true);
    const missions = JSON.parse(written(m).fee_distribution).missions;
    expect(missions[1]).toMatchObject({ id: 'esquisse__tc', tranche_id: 'tc', amount: 400, percentages: { architect: 70, 'c-bet': 30 } });
    expect(missions[0]).toMatchObject({ id: 'esquisse', tranche_id: 'tf', amount: 1000 });
    expect(response.totaux).toMatchObject({ ferme: 1000, conditionnel: 400, global: 1400 });
  });

  it('refuse une tranche quand le mode tranches est désactivé, et une mission inconnue sans creer', async () => {
    const m = stub();
    expect((await run({ proposal_id: 'p1', action: 'set_missions', missions: [{ nom: 'Esquisse', tranche: 'Tranche ferme 2' }] })).response.error).toContain('introuvable');
    expect((await run({ proposal_id: 'p1', action: 'set_missions', missions: [{ nom: 'Mission fantôme', montant: 10 }] })).response.error).toContain('creer: true');
    expect(puts(m)).toHaveLength(0);
    const created = await run({ proposal_id: 'p1', action: 'set_missions', missions: [{ nom: 'Mission fantôme', creer: true, categorie: 'Missions complémentaires', montant: 10 }] });
    expect(created.response.missions_creees).toEqual(['Mission fantôme']);
  });

  it('retire une mission seulement après confirmation', async () => {
    const m = stub();
    expect((await run({ proposal_id: 'p1', action: 'remove_missions', missions: [{ nom: 'Esquisse' }] })).response.needs_confirmation).toBe(true);
    expect(puts(m)).toHaveLength(0);
    await run({ proposal_id: 'p1', action: 'remove_missions', missions: [{ nom: 'Esquisse' }], confirm: true });
    expect(JSON.parse(written(m).fee_distribution).missions.map((x: any) => x.id)).toEqual(['aps']);
  });

  it('annonce le nouveau total du devis, recalculé par le serveur', async () => {
    const m = stub();
    const lire = m.getMockImplementation()!;
    m.mockImplementation(async (url: string, init?: any) => (init?.method === 'PUT'
      ? { ok: true, status: 200, json: async () => ({ id: 'p1', amount: 7500, fee_distribution: JSON.parse(init.body).fee_distribution }) }
      : lire(url, init)));
    const { response } = await run({ proposal_id: 'p1', action: 'set_missions', missions: [{ nom: 'OPC', creer: true, categorie: 'Mission Exécution', montant: 2500 }] });
    expect(response).toMatchObject({ honoraires_ht_avant: 5000, honoraires_ht_du_devis: 7500 });
    expect(written(m)).not.toHaveProperty('amount');
  });

  it('refuse une répartition illisible au lieu de la traiter comme vide', async () => {
    const m = stub('{pas du json');
    const { response } = await run({ proposal_id: 'p1', action: 'set_missions', missions: [{ nom: 'Esquisse', montant: 5 }] });
    expect(response.error).toContain('illisible');
    expect(puts(m)).toHaveLength(0);
  });

  it('retire une tranche : ses missions passent dans la ferme, après confirmation', async () => {
    const data = { tranches: [{ id: 'tf', label: 'Ferme', type: 'ferme' }, { id: 'tc', label: 'Option', type: 'conditionnelle' }], missions: [
      { id: 'a', name: 'A', category: 'Mission base', amount: 100, percentages: { architect: 100 }, tranche_id: 'tf' },
      { id: 'b', name: 'B', category: 'Mission base', amount: 50, percentages: { architect: 100 }, tranche_id: 'tc' }] };
    const m = stub(data);
    const args = { proposal_id: 'p1', action: 'set_tranches', tranches: [{ id: 'tf', label: 'Ferme', type: 'ferme' }] };
    expect((await run(args)).response.needs_confirmation).toBe(true);
    expect(puts(m)).toHaveLength(0);
    await run({ ...args, confirm: true });
    expect(JSON.parse(written(m).fee_distribution).missions.map((x: any) => x.tranche_id)).toEqual(['tf', 'tf']);
  });
});
