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

  describe('lecture par lien BOAMP et reprise de l\'historique', () => {
    it('lit un avis par son lien, sans texte', async () => {
      const m = stub({ 'POST /api/award-notices/preview': { body: { notice: { title: 'Concours', winners: [{ name: 'Cabinet A' }], groupMembers: [], criteria: [], warnings: [] }, existing: null } } });
      const r = await run({ action: 'preview', url: 'https://www.boamp.fr/pages/avis/?q=idweb:26-116815' });
      expect(r.response.laureats).toEqual(['Cabinet A']);
      expect(bodyOf(m, 'POST', '/api/award-notices/preview')).toEqual({ url: 'https://www.boamp.fr/pages/avis/?q=idweb:26-116815' });
    });

    it('n\'envoie pas de groupement corrigé pour un avis lu par lien (avis public)', async () => {
      const m = stub({ 'POST /api/award-notices/import': { status: 201, body: { created: true, visibility: 'public', notice: { id: 'n1' }, warnings: [] } } });
      const r = await run({ action: 'import', url: '26-116815', group_members: [{ name: 'X', role: 'bet' }] });
      expect(r.response).toMatchObject({ success: true, visibilite: 'public' });
      expect(bodyOf(m, 'POST', '/api/award-notices/import')).toEqual({ url: '26-116815' });
    });

    it('exige un texte ou un lien', async () => {
      const m = stub({});
      expect((await run({ action: 'import', text: 'trop court' })).response.error).toContain('url');
      expect(m).not.toHaveBeenCalled();
    });

    it('compte les avis de l\'historique sans confirmation ni écriture', async () => {
      const m = stub({ 'POST /api/award-notices/history': { body: { total: 1934, created: 0, existing: 0, skipped: [], done: true, next_offset: null, dry_run: true } } });
      const r = await run({ action: 'history', du: '2024-01-01', au: '2024-12-31', dry_run: true });
      expect(r.response).toMatchObject({ total_periode: 1934, nouveaux: 0 });
      expect(bodyOf(m, 'POST', '/api/award-notices/history')).toEqual({ from: '2024-01-01', to: '2024-12-31', dry_run: true });
    });

    it('demande l\'accord avant d\'ajouter des avis publics, puis reprend page par page', async () => {
      const m = stub({ 'POST /api/award-notices/history': { body: { total: 130, created: 100, existing: 0, skipped: [], done: false, next_offset: 100 } } });
      const ask = await run({ action: 'history', du: '2025-01-01', au: '2025-12-31', department: '54' });
      expect(ask.response.needs_confirmation).toBe(true);
      expect(m).not.toHaveBeenCalled();
      const go = await run({ action: 'history', du: '2025-01-01', au: '2025-12-31', department: '54', confirm: true });
      expect(go.response).toMatchObject({ nouveaux: 100, fini: false, suite: 100 });
      expect(bodyOf(m, 'POST', '/api/award-notices/history')).toEqual({ from: '2025-01-01', to: '2025-12-31', department: '54' });
      await run({ action: 'history', du: '2025-01-01', au: '2025-12-31', department: '54', confirm: true, offset: 100 });
      expect(m.mock.calls[1][1].body).toContain('"offset":100');
    });

    it('reprend l\'historique TED d\'un pays étranger et refuse la France ou un pays absent', async () => {
      const m = stub({ 'POST /api/award-notices/history': { body: { total: 560, created: 0, existing: 0, skipped: [], done: true, next_offset: null, dry_run: true } } });
      await run({ action: 'history', source: 'ted', country: 'deu', du: '2025-01-01', au: '2025-12-31', dry_run: true });
      expect(bodyOf(m, 'POST', '/api/award-notices/history')).toEqual({ from: '2025-01-01', to: '2025-12-31', source: 'ted', country: 'DEU', dry_run: true });
      const m2 = stub({});
      expect((await run({ action: 'history', source: 'ted', country: 'FRA', du: '2025-01-01', au: '2025-12-31', dry_run: true })).response.error).toContain('BOAMP');
      expect((await run({ action: 'history', source: 'ted', du: '2025-01-01', au: '2025-12-31', dry_run: true })).response.error).toContain('country');
      expect(m2).not.toHaveBeenCalled();
    });

    it('refuse des dates ou un département mal formés sans appeler le serveur', async () => {
      const m = stub({});
      expect((await run({ action: 'history', du: '2025', au: '2025-12-31' })).response.error).toContain('YYYY-MM-DD');
      expect((await run({ action: 'history', du: '2025-01-01', au: '2025-12-31', department: 'x' })).response.error).toContain('department');
      expect(m).not.toHaveBeenCalled();
    });
  });
});
