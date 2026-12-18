import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildAgentTools, executeAgentAction, describeAuthorizedResources } from '../packages/archioffice-agents/src/server/tools';
import { MCP_TOOL_NAMES } from '../packages/archioffice-agents/src/server/mcp/tools';
import { capabilitiesFromAgent, AGENT_DEFAULT_ACTION_SCOPES } from '../packages/archioffice-agents/src/types';

const NO_CAPS = { action_scopes: [] as string[], web_fetch_enabled: false, mail_enabled: false, mail_send_enabled: false, geo_enabled: false, docs_read_enabled: false };
const auth = { authorization: 'Bearer x' };
const caps = (scopes: string[]) => capabilitiesFromAgent({ ...NO_CAPS, action_scopes: scopes });
type Handler = (url: string, method: string, body: any) => any;
type Route = any | Handler | { status: number; body: any };

const stub = (routes: Record<string, Route>) => {
  const mock = vi.fn(async (url: string, init?: any) => {
    const method = init?.method || 'GET';
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    const path = url.replace(/^https?:\/\/[^/]+/, '').split('?')[0];
    const key = Object.keys(routes).find(k => { const [m, ...p] = k.split(' '); return m === method && path === p.join(' '); });
    const r = key ? routes[key] : [];
    const value = typeof r === 'function' ? r(url, method, body) : r;
    if (value && typeof value === 'object' && 'status' in value && 'body' in value) {
      return { ok: value.status < 400, status: value.status, json: async () => value.body };
    }
    return { ok: true, status: 200, json: async () => value };
  });
  vi.stubGlobal('fetch', mock);
  return mock;
};
const sent = (m: ReturnType<typeof stub>, method: string, part: string) =>
  m.mock.calls.filter(c => (c[1]?.method || 'GET') === method && c[0].includes(part)).map(c => (typeof c[1]?.body === 'string' ? JSON.parse(c[1].body) : undefined));
const run = (scopes: string[], args: any) => executeAgentAction('http://localhost', auth, caps(scopes), { name: 'manage_stagiaires', args }) as Promise<{ response: any }>;

const zoha = {
  id: 's1', contact_id: 'c1', prenom: 'Zoha', nom: 'YOUSSEFI', email: 'zoha@example.test', telephone: null,
  ecole: null, formation: null, niveau: null, mission: null, date_debut: '2027-02-08', date_fin: '2027-05-22',
  heures_par_semaine: 35, jours_absence: 0, gratification_mensuelle: null, date_naissance: null, interrompu: false,
  date_interruption: null, notes: null, tuteur_id: 'u1', statut: 'prevu', jours_avant_fin: 155, contact_supprime: false,
  calcul: { joursPresence: 68, heures: 476, gratificationDue: true, minimumMensuelPlein: 650.4, minimumTotal: 2094.4, prevuTotal: null, alertes: [{ code: 'gratification_manquante', niveau: 'attention' }] },
};
const team = [
  { id: 'u1', name: 'Khaldoun Sektaoui', email: 'k@example.test', system_role: 'admin' },
  { id: 'u2', name: 'Marie Durand', email: 'm@example.test', system_role: 'member' },
  { id: 'u3', name: 'Invité Externe', email: 'i@example.test', system_role: 'guest' },
];

describe('outil manage_stagiaires (suivi des stagiaires)', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('est proposé avec le périmètre stagiaires seulement, et au MCP', () => {
    expect(buildAgentTools(caps(['stagiaires'])).map(t => t.name)).toContain('manage_stagiaires');
    expect(buildAgentTools(caps(['contacts', 'projects'])).map(t => t.name)).not.toContain('manage_stagiaires');
    expect(MCP_TOOL_NAMES).toContain('manage_stagiaires');
  });

  it("n'ouvre aucune action CRUD générique sur les stagiaires", async () => {
    const tools = buildAgentTools(caps(['stagiaires']));
    expect(tools.map(t => t.name)).not.toContain('create_record');
    expect(describeAuthorizedResources(['stagiaires'])).toContain('manage_stagiaires');
    const r = await executeAgentAction('http://localhost', auth, caps(['stagiaires']), { name: 'search_records', args: { resource: 'stagiaires', query: 'zoha' } }) as { response: any };
    expect(r.response.error).toBeTruthy();
  });

  it('est donné par défaut au métier de secrétaire', () => {
    expect(AGENT_DEFAULT_ACTION_SCOPES['secretaire']).toContain('stagiaires');
  });

  it('refuse sans le périmètre, sans appeler le serveur', async () => {
    const m = stub({});
    const r = await run(['contacts'], { action: 'list' });
    expect(r.response.error).toContain("n'est pas activé");
    expect(m).not.toHaveBeenCalled();
  });

  it('lit la fiche par le nom, avec le tuteur nommé et le calcul du serveur', async () => {
    stub({ 'GET /api/stagiaires': [zoha], 'GET /api/team': team });
    const r = await run(['stagiaires'], { action: 'get', stagiaire: 'zoha youssefi' });
    expect(r.response.stagiaire).toMatchObject({
      id: 's1', stagiaire: 'Zoha YOUSSEFI', date_debut: '2027-02-08', date_fin: '2027-05-22', statut: 'prevu',
      tuteur: { id: 'u1', nom: 'Khaldoun Sektaoui' },
    });
    expect(r.response.stagiaire.calcul).toMatchObject({ gratification_obligatoire: true, minimum_mensuel_legal: 650.4 });
    expect(r.response.stagiaire.calcul.alertes).toEqual(['gratification_manquante (attention)']);
  });

  it('liste les fiches filtrées par statut', async () => {
    stub({ 'GET /api/stagiaires': [zoha, { ...zoha, id: 's2', prenom: 'Léo', nom: 'Martin', statut: 'termine' }], 'GET /api/team': team });
    const r = await run(['stagiaires'], { action: 'list', statut: 'termine' });
    expect(r.response.count).toBe(1);
    expect(r.response.stagiaires[0].stagiaire).toBe('Léo Martin');
  });

  it("modifie seulement les champs donnés et désigne le tuteur par son nom", async () => {
    const m = stub({
      'GET /api/stagiaires': [zoha],
      'GET /api/team': team,
      'PUT /api/stagiaires/s1': (_u: string, _m: string, body: any) => ({ ...zoha, ...body }),
    });
    const r = await run(['stagiaires'], { action: 'update', stagiaire: 'Youssefi', ecole: 'ENSA Nancy', gratification_mensuelle: 700, tuteur: 'marie durand' });
    expect(r.response.success).toBe(true);
    expect(sent(m, 'PUT', '/api/stagiaires/s1')[0]).toEqual({ ecole: 'ENSA Nancy', gratification_mensuelle: 700, tuteur_id: 'u2' });
    expect(r.response.stagiaire.tuteur).toEqual({ id: 'u2', nom: 'Marie Durand' });
  });

  it("refuse un tuteur hors de l'équipe (invité compris) sans rien écrire", async () => {
    const m = stub({ 'GET /api/stagiaires': [zoha], 'GET /api/team': team });
    const r = await run(['stagiaires'], { action: 'update', stagiaire_id: 's1', tuteur: 'Invité Externe' });
    expect(r.response.error).toContain("ne fait pas partie de l'équipe");
    expect(sent(m, 'PUT', '/api/stagiaires')).toHaveLength(0);
  });

  it('crée une fiche à partir du nom du contact', async () => {
    const m = stub({
      'GET /api/contacts': [{ id: 'c9', first_name: 'Inès', last_name: 'Petit' }],
      'GET /api/team': team,
      'POST /api/stagiaires': (_u: string, _m: string, body: any) => ({ ...zoha, id: 's9', prenom: 'Inès', nom: 'Petit', ...body }),
    });
    const r = await run(['stagiaires'], { action: 'create', contact: 'Petit Inès', date_debut: '2027-03-01', date_fin: '2027-06-30', tuteur: 'k@example.test' });
    expect(r.response.success).toBe(true);
    expect(sent(m, 'POST', '/api/stagiaires')[0]).toEqual({ contact_id: 'c9', date_debut: '2027-03-01', date_fin: '2027-06-30', tuteur_id: 'u1' });
  });

  it("demande de créer d'abord le contact quand il n'existe pas", async () => {
    const m = stub({ 'GET /api/contacts': [] });
    const r = await run(['stagiaires'], { action: 'create', contact: 'Inconnu', date_debut: '2027-03-01', date_fin: '2027-06-30' });
    expect(r.response.error).toContain('contact');
    expect(sent(m, 'POST', '/api/stagiaires')).toHaveLength(0);
  });

  it("relaie le refus du serveur pour une personne qui n'a pas le rôle", async () => {
    stub({ 'GET /api/stagiaires': { status: 403, body: { error: 'Accès refusé' } } });
    const r = await run(['stagiaires'], { action: 'list' });
    expect(r.response.error).toBe('Accès refusé');
    expect(r.response.instruction).toContain('réservé');
  });

  it('supprime une fiche seulement après confirmation', async () => {
    const m = stub({ 'GET /api/stagiaires': [zoha], 'DELETE /api/stagiaires/s1': { success: true } });
    const first = await run(['stagiaires'], { action: 'remove', stagiaire: 'Zoha YOUSSEFI' });
    expect(first.response).toMatchObject({ needs_confirmation: true, concerne: { stagiaire_id: 's1' } });
    expect(sent(m, 'DELETE', '/api/stagiaires/s1')).toHaveLength(0);
    const ok = await run(['stagiaires'], { action: 'remove', stagiaire_id: 's1', confirm: true });
    expect(ok.response.success).toBe(true);
    expect(sent(m, 'DELETE', '/api/stagiaires/s1')).toHaveLength(1);
  });
});
