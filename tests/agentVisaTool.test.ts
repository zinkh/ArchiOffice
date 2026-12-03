import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildAgentTools, executeAgentAction } from '../packages/archioffice-agents/src/server/tools';
import { capabilitiesFromAgent } from '../packages/archioffice-agents/src/types';

const NO_CAPS = { action_scopes: [] as string[], web_fetch_enabled: false, mail_enabled: false, mail_send_enabled: false, geo_enabled: false, docs_read_enabled: false };
const auth = { authorization: 'Bearer x' };
const caps = (scopes: string[]) => capabilitiesFromAgent({ ...NO_CAPS, action_scopes: scopes });
type Handler = (url: string, method: string, body: any) => any;

const stub = (routes: Record<string, any | Handler>) => {
  const mock = vi.fn(async (url: string, init?: any) => {
    const method = init?.method || 'GET';
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    const key = Object.keys(routes).find(k => { const [m, ...p] = k.split(' '); return m === method && url.includes(p.join(' ')); });
    const r = key ? routes[key] : [];
    return { ok: true, status: 200, json: async () => (typeof r === 'function' ? r(url, method, body) : r) };
  });
  vi.stubGlobal('fetch', mock);
  return mock;
};
const sent = (m: ReturnType<typeof stub>, method: string, part: string) =>
  m.mock.calls.filter(c => (c[1]?.method || 'GET') === method && c[0].includes(part)).map(c => (typeof c[1]?.body === 'string' ? JSON.parse(c[1].body) : undefined));
const run = (scopes: string[], args: any) => executeAgentAction('http://localhost', auth, caps(scopes), { name: 'manage_visas', args }) as Promise<{ response: any }>;

const recap = { lots: [{ id: 'l1', lot_number: '02', lot_title: 'Gros oeuvre' }, { id: 'l2', lot_number: '03', lot_title: 'Charpente' }], entreprises: [{ key: 'dupont', nom: 'Dupont SARL' }], indicateurs: { total: 1 }, lignes: [] };

describe('outil manage_visas (suivi VISA)', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('est proposé avec le périmètre des opérations seulement', () => {
    expect(buildAgentTools(caps(['projects'])).map(t => t.name)).toContain('manage_visas');
    expect(buildAgentTools(caps(['contacts'])).map(t => t.name)).not.toContain('manage_visas');
  });

  it("crée une fiche : le lot se désigne par son numéro et le serveur attribue le numéro d'envoi", async () => {
    const m = stub({
      'GET /visa-suivi/recap': recap,
      'POST /visa-suivi/fiches': { id: 'f1', title: 'VISA lot 02', entreprise_nom: 'Dupont SARL', numero_envoi: 1, status: 'pending', lignes: [{ id: 'd1', designation: 'Plan de ferraillage', etat: 'en_attente' }] },
    });
    const r = await run(['projects'], { project_id: 'p1', action: 'create_fiche', lot: '02', entreprise: 'Dupont SARL', lignes: [{ designation: 'Plan de ferraillage', type: 'plan', indice: 'A', inconnu: 'x' }] });
    expect(r.response.success).toBe(true);
    expect(r.response.fiche).toMatchObject({ numero_envoi: 1, statut: 'pending' });
    const corps = sent(m, 'POST', '/visa-suivi/fiches')[0];
    expect(corps).toMatchObject({ lot_id: 'l1', entreprise_nom: 'Dupont SARL' });
    expect(corps.lignes[0]).toEqual({ designation: 'Plan de ferraillage', type: 'plan', indice: 'A' });
  });

  it('refuse un lot inconnu et liste les lots possibles', async () => {
    const m = stub({ 'GET /visa-suivi/recap': recap });
    const r = await run(['projects'], { project_id: 'p1', action: 'create_fiche', lot: '99', entreprise: 'Dupont SARL' });
    expect(r.response.error).toContain('introuvable');
    expect(r.response.lots_possibles).toHaveLength(2);
    expect(sent(m, 'POST', '/visa-suivi/fiches')).toHaveLength(0);
  });

  it("change l'état de lignes sans jamais écrire le statut de la fiche", async () => {
    const m = stub({ 'POST /visa-suivi/fiches/f1/etat': { success: true, mises_a_jour: 2, status: 'approved' } });
    const r = await run(['projects'], { project_id: 'p1', action: 'set_etat', fiche_id: 'f1', ligne_ids: ['d1', 'd2'], etat: 'V' });
    expect(r.response).toMatchObject({ success: true, mises_a_jour: 2, statut_fiche: 'approved' });
    expect(sent(m, 'POST', '/etat')[0]).toEqual({ ligne_ids: ['d1', 'd2'], etat: 'V' });
  });

  it("crée l'indice suivant comme une nouvelle ligne", async () => {
    const m = stub({ 'POST /visa-suivi/lignes/d1/indice': { ligne: { id: 'd3', designation: 'Plan', indice: 'B', etat: 'en_attente' }, status: 'pending' } });
    const r = await run(['projects'], { project_id: 'p1', action: 'new_indice', ligne_id: 'd1', indice: 'B' });
    expect(r.response.ligne).toMatchObject({ id: 'd3', indice: 'B' });
    expect(sent(m, 'POST', '/indice')[0]).toEqual({ indice: 'B' });
  });

  it('lit le récapitulatif filtré par entreprise', async () => {
    const m = stub({ 'GET /visa-suivi/recap': recap });
    const r = await run(['projects'], { project_id: 'p1', action: 'recap', entreprise: 'dupont sarl', historique: true });
    expect(r.response.indicateurs).toEqual({ total: 1 });
    const url = m.mock.calls.map(c => String(c[0])).find(u => u.includes('entreprise_key'))!;
    expect(url).toContain('entreprise_key=dupont');
    expect(url).toContain('historique=1');
  });

  it('supprime une fiche seulement après confirmation', async () => {
    const m = stub({ 'GET /visa-suivi/fiches/f1': { id: 'f1', title: 'VISA lot 02', entreprise_nom: 'Dupont SARL', lignes: [{}, {}] }, 'DELETE /visa-suivi/fiches/f1': { success: true } });
    const first = await run(['projects'], { project_id: 'p1', action: 'remove_fiche', fiche_id: 'f1' });
    expect(first.response).toMatchObject({ needs_confirmation: true, concerne: { nb_lignes: 2 } });
    expect(sent(m, 'DELETE', '/fiches/f1')).toHaveLength(0);
    const ok = await run(['projects'], { project_id: 'p1', action: 'remove_fiche', fiche_id: 'f1', confirm: true });
    expect(ok.response.success).toBe(true);
    expect(sent(m, 'DELETE', '/fiches/f1')).toHaveLength(1);
  });
});
