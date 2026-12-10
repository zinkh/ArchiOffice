import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildAgentTools, executeAgentAction } from '../packages/archioffice-agents/src/server/tools';
import { capabilitiesFromAgent } from '../packages/archioffice-agents/src/types';

const NO_CAPS = { action_scopes: [] as string[], web_fetch_enabled: false, mail_enabled: false, mail_send_enabled: false, geo_enabled: false, docs_read_enabled: false };
const auth = { authorization: 'Bearer x' };
const caps = (scopes: string[]) => capabilitiesFromAgent({ ...NO_CAPS, action_scopes: scopes });

const stub = (routes: Record<string, { status?: number; body: any }>) => {
  const mock = vi.fn(async (url: string, init?: any) => {
    const method = init?.method || 'GET';
    const key = Object.keys(routes).find(k => { const [m, ...p] = k.split(' '); return m === method && url.includes(p.join(' ')); });
    const r = key ? routes[key] : { status: 404, body: { error: 'inconnu' } };
    const status = r.status ?? 200;
    return { ok: status < 400, status, json: async () => r.body };
  });
  vi.stubGlobal('fetch', mock);
  return mock;
};
const bodyOf = (m: ReturnType<typeof stub>, method: string, part: string) =>
  m.mock.calls.filter(c => (c[1]?.method || 'GET') === method && c[0].includes(part)).map(c => (typeof c[1]?.body === 'string' ? JSON.parse(c[1].body) : undefined))[0];
const run = (args: any, scopes = ['tenders']) => executeAgentAction('http://localhost', auth, caps(scopes), { name: 'manage_award_notices', args }) as Promise<{ response: any }>;

describe('outil manage_award_notices (veille concurrentielle)', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('est proposé avec le périmètre des appels d\'offres seulement', () => {
    expect(buildAgentTools(caps(['tenders'])).map(t => t.name)).toContain('manage_award_notices');
    expect(buildAgentTools(caps(['projects'])).map(t => t.name)).not.toContain('manage_award_notices');
  });

  it('résume les statistiques et rappelle que ce sont des marchés remportés', async () => {
    const m = stub({ 'GET /api/award-notices/stats': { body: {
      totals: { notices: 3, withGroup: 2, averageOffers: 4.5, smeShare: 0.4, averageTechnicalWeight: 65 }, coverage: 66.7,
      byYear: [{ key: '2026', label: '2026', count: 3 }], topWinners: [{ key: 'a', label: 'Cabinet A', count: 2 }], topBuyers: [], byDepartment: [], byCity: [],
      betByRole: { structure: [{ key: 'x', label: 'BET X', count: 2 }], fluides: [] }, links: [{ buyer: 'Ville A', winner: 'Cabinet A', count: 2 }],
    } } });
    const r = await run({ action: 'stats', du: '2025-01-01', department: '67' });
    expect(r.response).toMatchObject({ avis_analyses: 3, titulaires: [{ nom: 'Cabinet A', marches: 2 }], bureaux_etudes: { structure: [{ nom: 'BET X', marches: 2 }] } });
    expect(r.response.bureaux_etudes.fluides).toBeUndefined();
    expect(r.response.rappel).toContain('pas des taux de réussite');
    expect(m.mock.calls[0][0]).toContain('from=2025-01-01');
    expect(m.mock.calls[0][0]).toContain('department=67');
  });

  it('refuse une date ou un département mal formés sans appeler le serveur', async () => {
    const m = stub({});
    expect((await run({ action: 'stats', du: '01/01/2025' })).response.error).toContain('YYYY-MM-DD');
    expect((await run({ action: 'group_proposal', department: 'abc' })).response.error).toContain('département');
    expect(m).not.toHaveBeenCalled();
  });

  it('relaie le refus du plan Enterprise', async () => {
    stub({ 'GET /api/award-notices/stats': { status: 403, body: { error: 'Réservé au plan Enterprise.', code: 'ENTERPRISE_ONLY' } } });
    const r = await run({ action: 'stats' });
    expect(r.response.error).toContain('Enterprise');
  });

  it('transmet le maître d\'ouvrage visé et rend la proposition de groupement', async () => {
    const m = stub({ 'GET /api/award-notices/group-proposal': { body: {
      basis: { notices: 4, noticesWithGroup: 3, matchingBuyer: 2, matchingDepartment: 1 },
      roles: [{ role: 'structure', presence: 1, suggested: true, candidates: [{ key: 'x', name: 'BET X', total: 3, atBuyer: 2, inDepartment: 1, recent: 2, score: 12, contact: { id: 'c1', name: 'Ana Roy' } }] }],
      pairs: [],
    } } });
    const r = await run({ action: 'group_proposal', buyer: 'Ville A', department: '67' });
    expect(m.mock.calls[0][0]).toContain('buyer=Ville+A');
    expect(r.response.specialites[0]).toMatchObject({ specialite: 'structure', presence_pct: 100, a_prevoir: true });
    expect(r.response.specialites[0].candidats[0]).toMatchObject({ nom: 'BET X', contact: { id: 'c1', name: 'Ana Roy' } });
  });

  it('lit un avis sans l\'enregistrer, puis l\'importe avec le groupement corrigé', async () => {
    const texte = 'Avis de résultats : '.padEnd(80, 'x');
    const m = stub({
      'POST /api/award-notices/preview': { body: { notice: { title: 'Pharmacie', buyer: { name: 'HUS' }, winners: [{ name: 'GRABLI' }], groupMembers: [], warnings: [] }, existing: null } },
      'POST /api/award-notices/import': { status: 201, body: { created: true, visibility: 'private', notice: { id: 'n1' }, warnings: [] } },
    });
    const p = await run({ action: 'preview', text: texte });
    expect(p.response).toMatchObject({ titre: 'Pharmacie', laureats: ['GRABLI'] });
    const i = await run({ action: 'import', text: texte, group_members: [{ name: 'BET X', role: 'structure', isMandataire: false }] });
    expect(i.response).toMatchObject({ success: true, cree: true, avis_id: 'n1' });
    expect(bodyOf(m, 'POST', '/import').group_members).toHaveLength(1);
    expect(bodyOf(m, 'POST', '/preview').group_members).toBeUndefined();
    expect((await run({ action: 'import', text: 'trop court' })).response.error).toContain('text');
  });

  it('ajoute les lauréats aux concurrents et change le statut', async () => {
    const m = stub({
      'POST /api/award-notices/n1/competitors': { body: { added: 1, skipped: 0 } },
      'PUT /api/award-notices/n1/status': { body: { success: true, status: 'ignore' } },
    });
    expect((await run({ action: 'add_competitors', notice_id: 'n1', tender_id: 't1' })).response).toMatchObject({ success: true, added: 1 });
    expect(bodyOf(m, 'POST', '/competitors')).toEqual({ tender_id: 't1' });
    expect((await run({ action: 'set_status', notice_id: 'n1', status: 'ignore' })).response).toMatchObject({ success: true });
    expect((await run({ action: 'set_status', notice_id: 'n1', status: 'autre' })).response.error).toContain('status');
    expect((await run({ action: 'add_competitors', notice_id: 'n1' })).response.error).toContain('tender_id');
  });
});

describe('manage_award_notices : group_argument (crédits IA)', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('demande confirmation avant de consommer des crédits IA, sans appeler le serveur', async () => {
    const m = stub({});
    const r = await run({ action: 'group_argument', buyer: 'Ville A', department: '67' });
    expect(r.response).toMatchObject({ needs_confirmation: true, concerne: { action: 'group_argument', buyer: 'Ville A', department: '67' } });
    expect(r.response.cout).toContain('crédits IA');
    expect(m).not.toHaveBeenCalled();
  });

  it('rédige l\'argumentaire après confirmation et rappelle de le relire', async () => {
    const m = stub({ 'POST /api/award-notices/group-proposal/argument': { body: { text: 'Synthèse du groupement.', basis: { notices: 4, noticesWithGroup: 3, matchingBuyer: 2, matchingDepartment: 1 } } } });
    const r = await run({ action: 'group_argument', buyer: 'Ville A', tender_id: 't1', confirm: true });
    expect(r.response).toMatchObject({ argumentaire: 'Synthèse du groupement.', fondee_sur: { groupements_lus: 3 } });
    expect(r.response.rappel).toContain('relire');
    expect(bodyOf(m, 'POST', '/argument')).toEqual({ buyer: 'Ville A', tender_id: 't1' });
  });

  it('relaie le refus quand il n\'y a pas d\'historique ou que le crédit est épuisé', async () => {
    stub({ 'POST /api/award-notices/group-proposal/argument': { status: 402, body: { error: 'Crédit IA épuisé. Veuillez recharger votre compte.', code: 'NO_TOKENS' } } });
    expect((await run({ action: 'group_argument', confirm: true })).response.error).toContain('Crédit IA épuisé');
  });

  it('refuse un département mal formé avant toute confirmation', async () => {
    const m = stub({});
    expect((await run({ action: 'group_argument', department: 'abc' })).response.error).toContain('département');
    expect(m).not.toHaveBeenCalled();
  });
});
