import { afterEach, describe, expect, it, vi } from 'vitest';
import { executeAgentAction } from '../packages/archioffice-agents/src/server/tools';
import { capabilitiesFromAgent } from '../packages/archioffice-agents/src/types';

const caps = capabilitiesFromAgent({ action_scopes: ['projects'], web_fetch_enabled: false, mail_enabled: false, mail_send_enabled: false, geo_enabled: false, docs_read_enabled: false } as any);
const run = async (action: string, args: Record<string, unknown> = {}) => (await executeAgentAction('http://localhost', { authorization: 'Bearer x' }, caps, { name: 'manage_consultation', args: { project_id: 'p1', action, ...args } }) as { response: any }).response;
function setup(stale = false) {
  let consultation: any = { marche: { rc_date_limite: '2026-11-30', rc_heure_limite: '12:00', objet: 'Travaux' }, entreprises: [{ id: 'e1', nom: 'Entreprise A', lots_ids: ['l1'] }, { id: 'e2', nom: 'Entreprise B', lots_ids: ['l2'] }], creneaux_visite: [], offres: [{ id: 'o1' }] };
  const writes: any[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    const response = (body: any, status = 200) => ({ ok: status < 400, status, json: async () => body });
    if (url.endsWith('/lots')) return response([{ id: 'l1', lot_number: '07', lot_title: 'Peinture' }, { id: 'l2', lot_number: '10', lot_title: 'Electricite' }]);
    if (url.endsWith('/act') && init.method === 'GET') return response({ consultation, updated_at: 'version-1' });
    if (url.endsWith('/act') && init.method === 'PUT') {
      const body = JSON.parse(String(init.body)); writes.push(body);
      if (stale) return response({ code: 'DOC_STALE', error: 'Conflit' }, 409);
      consultation = body.consultation;
      return response({ id: 'act' });
    }
    return response({ error: 'unexpected' }, 404);
  }));
  return { writes, read: () => consultation };
}
afterEach(() => vi.unstubAllGlobals());

describe('ACT : échéance RC et créneaux de visite', () => {
  it('modifie la date seule, conserve heure, objet, offres et verrou de concurrence', async () => {
    const m = setup();
    expect(await run('get_echeance_rc')).toMatchObject({ rc_date_limite: '2026-11-30', rc_heure_limite: '12:00' });
    expect(await run('set_echeance_rc', { rc_date_limite: '2026-12-31' })).toMatchObject({ success: true, rc_date_limite: '2026-12-31', rc_heure_limite: '12:00' });
    expect(m.read().marche.objet).toBe('Travaux');
    expect(m.read().offres).toEqual([{ id: 'o1' }]);
    expect(m.writes[0].base_updated_at).toBe('version-1');
    expect((await run('set_echeance_rc', { rc_date_limite: '2026-02-30' })).error).toBeDefined();
    expect(m.writes).toHaveLength(1);
  });
  it('crée sans doublon, inscrit deux entreprises, déplace puis supprime après désinscription et confirmation', async () => {
    const m = setup();
    const date_heure = '2026-12-21T09:00';
    const added = await run('add_visite', { date_heure });
    expect(added.success).toBe(true);
    const visite_id = added.creneau.id;
    expect(await run('add_visite', { date_heure })).toMatchObject({ already_done: true });
    const entreprises = [{ entreprise: 'e1' }, { entreprise: 'e2', visite_presence: 'confirmee' }];
    expect(await run('set_visite_entreprises', { visite_id, entreprises })).toMatchObject({ success: true });
    expect((await run('list_visites')).creneaux[0].entreprises).toHaveLength(2);
    expect(m.read().entreprises[0]).toMatchObject({ visite_presence: 'prevue', lots_ids: ['l1'] });
    expect(await run('update_visite', { visite_id, date_heure: '2026-12-21T10:00' })).toMatchObject({ success: true });
    expect((await run('remove_visite', { visite_id, confirm: true })).error).toBeDefined();
    expect(await run('set_visite_entreprises', { visite_id, entreprises: entreprises.map(e => ({ entreprise: e.entreprise, retirer_visite: true })) })).toMatchObject({ success: true });
    expect(await run('remove_visite', { visite_id })).toMatchObject({ needs_confirmation: true });
    expect(await run('remove_visite', { visite_id, confirm: true })).toMatchObject({ success: true });
    expect(m.read().creneaux_visite).toEqual([]);
    expect(m.read().entreprises).toHaveLength(2);
  });
  it('refuse un conflit de concurrence sans annoncer de succès', async () => {
    const m = setup(true);
    expect(await run('set_echeance_rc', { rc_date_limite: '2026-12-31' })).toMatchObject({ code: 'DOC_STALE' });
    expect(m.read().marche.rc_date_limite).toBe('2026-11-30');
  });
});
