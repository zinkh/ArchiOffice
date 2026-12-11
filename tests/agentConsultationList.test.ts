// manage_consultation list : fiche contact, analyse géographique, erreurs de lecture distinctes.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { executeAgentAction } from '../packages/archioffice-agents/src/server/tools';
import { capabilitiesFromAgent } from '../packages/archioffice-agents/src/types';
import { adresseDuContact, analyseGeographique, departementDepuisCodePostal, distanceKm, regionDepuisDepartement, requeteGeocodage } from '../packages/archioffice-agents/src/server/consultationGeo';

const caps = capabilitiesFromAgent({ action_scopes: ['projects'], web_fetch_enabled: false, mail_enabled: false, mail_send_enabled: false, geo_enabled: false, docs_read_enabled: false } as any);
const run = (args: any) => executeAgentAction('http://localhost', { authorization: 'Bearer x' }, caps, { name: 'manage_consultation', args }) as Promise<{ response: any }>;

// Coordonnées réelles approchées : Saint-Dié-des-Vosges, Épinal, Nancy, Paris.
const PT: Record<string, [number, number]> = { 'saint-die': [6.95, 48.285], epinal: [6.45, 48.17], nancy: [6.18, 48.69], paris: [2.35, 48.85] };
const feature = (q: string) => {
  const k = q.includes('Paris') ? 'paris' : q.includes('Nancy') || q.includes('Champenoux') ? 'nancy' : q.includes('Épinal') ? 'epinal' : q.includes('Dié') ? 'saint-die' : null;
  return k ? { features: [{ properties: { score: 0.9, type: q.match(/^\d{5} /) ? 'municipality' : 'housenumber', label: q }, geometry: { coordinates: PT[k] } }] } : { features: [] };
};
const lots = [{ id: 'l1', lot_number: '01', lot_title: 'Gros oeuvre' }, { id: 'l2', lot_number: '02', lot_title: 'Charpente' }];
const ent = (id: string, nom: string, contact_id: string | undefined, lots_ids: string[]) => ({ id, nom, ...(contact_id ? { contact_id } : {}), lots_ids });
const contacts = [
  { id: 'c1', company_name: 'CHARPENTE HOUOT', siret: '11111111111111', address: '1 rue A', zip: '88100', city: 'Saint-Dié', email: 'a@x.fr', phone_work: '0300000000' },
  { id: 'c2', company_name: 'TORREILLES', zip: '54280', city: 'Champenoux' },
  { id: 'c3', company_name: 'PARISIENNE', address: '2 rue B', zip: '75001', city: 'Paris' },
  { id: 'c4', company_name: 'SANS ADRESSE' },
];
const consultation = { entreprises: [ent('e1', 'CHARPENTE HOUOT', 'c1', ['l1']), ent('e1b', 'Charpente Houot', 'c1', ['l2']), ent('e2', 'TORREILLES', 'c2', ['l2']), ent('e3', 'PARISIENNE', 'c3', ['l1']), ent('e4', 'SANS ADRESSE', 'c4', ['l1']), ent('e5', 'Sans fiche', undefined, ['l1'])], offres: [{ entreprise_id: 'e3', lot_id: 'l1', montant_base: 1000 }] };

const stub = (over: Record<string, any> = {}) => {
  const routes: Record<string, (url: string) => { ok: boolean; status: number; body: any }> = {
    '/act': () => ({ ok: true, status: 200, body: { consultation } }),
    '/lots': () => ({ ok: true, status: 200, body: lots }),
    '/api/contacts': () => ({ ok: true, status: 200, body: contacts }),
    '/full': () => ({ ok: true, status: 200, body: { id: 'p1', adresse_terrain: '3 rue du Chantier', cp_ville_terrain: '88100 Saint-Dié' } }),
    '/api/address-search': (u) => ({ ok: true, status: 200, body: feature(decodeURIComponent(u.split('q=')[1])) }),
    ...over,
  };
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const key = Object.keys(routes).find(k => url.includes(k))!;
    const r = routes[key](url);
    return { ok: r.ok, status: r.status, json: async () => r.body };
  }));
};

describe('manage_consultation list enrichi', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('reste rétrocompatible sans paramètre', async () => {
    stub();
    const r = (await run({ project_id: 'p1', action: 'list' })).response;
    expect(r.entreprises[0]).toMatchObject({ id: 'e1', nom: 'CHARPENTE HOUOT', contact_id: 'c1', lots: ['01'] });
    expect(r).toMatchObject({ etat_lecture: 'ok', nombre_entreprises: 6 });
    expect(r.geographic_analysis).toBeUndefined();
    expect(r.entreprises[0].contact).toBeUndefined();
  });

  it('rend la fiche contact : département et région déduits du code postal', async () => {
    stub();
    const r = (await run({ project_id: 'p1', action: 'list', include_contact_details: true })).response;
    expect(r.entreprises[0].contact).toMatchObject({ siret: '11111111111111', code_postal: '88100', departement: '88', region: 'Grand Est', email: 'a@x.fr', telephone: '0300000000' });
    expect(r.entreprises[4].fiche_contact).toBe('liee');
    expect(r.entreprises[5].fiche_contact).toBe('absente');
  });

  it('classe locale / extérieure / non géolocalisée, chaque entreprise une seule fois', async () => {
    stub();
    const r = (await run({ project_id: 'p1', action: 'list', include_geographic_analysis: true, local_radius_km: 30 })).response;
    const g = r.geographic_analysis;
    // Houot (2 lignes, un seul SIRET) = 1 ; Torreilles (Nancy, ~60 km) ; Parisienne ; Sans adresse ; Sans fiche
    expect(g).toMatchObject({ total_unique_companies: 5, local_companies: 1, external_companies: 2, unknown_location: 2, local_radius_km: 30 });
    expect(g.local_percentage_of_total).toBe(20);
    expect(g.local_percentage_of_located).toBe(33.3);
    expect(g.average_distance_km).toBeGreaterThan(30);
    expect(g.ventilation_par_lot.find((l: any) => l.lot === '01')).toMatchObject({ locales: 1, exterieures: 1, non_geolocalisees: 2 });
    expect(g.entreprises_non_geolocalisees.map((e: any) => e.raison)).toEqual(expect.arrayContaining(['adresse absente de la fiche contact', 'aucune fiche contact liée']));
  });

  it('un rayon plus large rend Nancy locale', async () => {
    stub();
    const g = (await run({ project_id: 'p1', action: 'list', include_geographic_analysis: true, local_radius_km: 100 })).response.geographic_analysis;
    expect(g.local_companies).toBe(2);
  });

  it('chantier sans adresse : aucune entreprise classée', async () => {
    stub({ '/full': () => ({ ok: true, status: 200, body: { id: 'p1' } }) });
    const g = (await run({ project_id: 'p1', action: 'list', include_geographic_analysis: true })).response.geographic_analysis;
    expect(g.disponible).toBe(false);
    expect(g.local_companies + g.external_companies).toBe(0);
    expect(g.unknown_location).toBe(5);
  });

  it('projet sans consultation ou consultation vide : etat_lecture explicite', async () => {
    stub({ '/act': () => ({ ok: true, status: 200, body: null }) });
    expect((await run({ project_id: 'p1', action: 'list' })).response).toMatchObject({ etat_lecture: 'consultation_absente', nombre_entreprises: 0 });
    stub({ '/act': () => ({ ok: true, status: 200, body: { consultation: { entreprises: [] } } }) });
    expect((await run({ project_id: 'p1', action: 'list' })).response.etat_lecture).toBe('consultation_vide');
  });

  it.each([[403, 'ACCESS_DENIED'], [401, 'ACCESS_DENIED'], [404, 'PROJECT_NOT_FOUND'], [500, 'CONSULTATION_READ_FAILED'], [503, 'CONSULTATION_READ_FAILED']])('erreur HTTP %i : code %s, jamais une liste vide', async (status, code) => {
    stub({ '/act': () => ({ ok: false, status, body: { error: 'x' } }) });
    const r = (await run({ project_id: 'p1', action: 'list' })).response;
    expect(r).toMatchObject({ code, http_status: status });
    expect(r.entreprises).toBeUndefined();
  });

  it('une panne de lecture des contacts est signalée, pas masquée', async () => {
    stub({ '/api/contacts': () => ({ ok: false, status: 500, body: {} }) });
    const r = (await run({ project_id: 'p1', action: 'list', include_contact_details: true })).response;
    expect(r.code).toBe('CONTACTS_READ_FAILED');
  });
});

describe('manage_consultation écritures', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('envoie base_updated_at et relaie le code 409 périmé', async () => {
    const puts: any[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: any) => {
      if (init?.method === 'PUT') { puts.push(JSON.parse(init.body)); return { ok: false, status: 409, json: async () => ({ error: 'périmé', code: 'DOC_STALE' }) }; }
      if (url.includes('/lots')) return { ok: true, status: 200, json: async () => lots };
      return { ok: true, status: 200, json: async () => ({ updated_at: '2026-12-11T10:00:00Z', consultation }) };
    }));
    const r = (await run({ project_id: 'p1', action: 'update', entreprises: [{ entreprise: 'SANS ADRESSE', relance_le: '2026-12-20' }] })).response;
    expect(puts[0].base_updated_at).toBe('2026-12-11T10:00:00Z');
    expect(r).toMatchObject({ code: 'DOC_STALE' });
  });
  it('retirer la dernière entreprise : l\'outil ne confirme jamais le vidage, le serveur tranche', async () => {
    const puts: any[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: any) => {
      if (init?.method === 'PUT') { puts.push(JSON.parse(init.body)); return { ok: true, status: 200, json: async () => ({}) }; }
      if (url.includes('/lots')) return { ok: true, status: 200, json: async () => lots };
      return { ok: true, status: 200, json: async () => ({ consultation: { entreprises: [ent('e1', 'SEULE', undefined, ['l1'])] } }) };
    }));
    await run({ project_id: 'p1', action: 'remove', entreprises: [{ entreprise: 'SEULE' }], confirm: true });
    expect(puts[0].confirm_vider).toBeUndefined();
    expect(puts[0].consultation.entreprises).toHaveLength(0);
  });
});

describe('consultationGeo (pur)', () => {
  it('distance à vol d’oiseau Paris-Nancy ~ 280 km', () => { expect(distanceKm({ lat: 48.85, lon: 2.35 }, { lat: 48.69, lon: 6.18 })).toBeGreaterThan(270); expect(distanceKm({ lat: 1, lon: 1 }, { lat: 1, lon: 1 })).toBe(0); });
  it('département et région depuis le code postal', () => {
    expect(departementDepuisCodePostal('88100')).toBe('88');
    expect(departementDepuisCodePostal('20000')).toBe('2A');
    expect(departementDepuisCodePostal('20200')).toBe('2B');
    expect(departementDepuisCodePostal('97400')).toBe('974');
    expect(regionDepuisDepartement('974')).toBe('Outre-mer');
    expect(departementDepuisCodePostal('ABC')).toBeNull();
    expect(regionDepuisDepartement('54')).toBe('Grand Est');
  });
  it('adresse de travail prioritaire, requête sans rue = commune', () => {
    const a = adresseDuContact({ address: '1 rue A', zip: '88100', city: 'X', address_work_street: '9 rue W', address_work_zip: '54000', address_work_city: 'Nancy' });
    expect(a).toEqual({ adresse: '9 rue W', code_postal: '54000', commune: 'Nancy' });
    expect(requeteGeocodage({ adresse: null, code_postal: '88100', commune: 'Saint-Dié' })).toEqual({ query: '88100 Saint-Dié', precision: 'commune' });
    expect(requeteGeocodage({ adresse: '1 rue A', code_postal: null, commune: null })).toBeNull();
  });
  it('un géocodage en (0,0) ou sous le score minimal n’est jamais classé', async () => {
    const mk = (hit: any) => analyseGeographique({ entreprises: [{ id: 'e', nom: 'X', contact_id: 'c', lots_ids: [] }], contacts: new Map([['c', { id: 'c', zip: '88100', city: 'X' }]]), lotLabel: String, chantier: { query: 'chantier' }, rayonKm: 50, geocoder: async q => (q === 'chantier' ? { lat: 48, lon: 6, score: 1, precision: 'adresse' } : hit) });
    expect((await mk({ lat: 0, lon: 0, score: 1, precision: 'commune' })).analyse.unknown_location).toBe(1);
    expect((await mk({ lat: 48, lon: 6, score: 0.2, precision: 'commune' })).analyse.unknown_location).toBe(1);
    expect((await mk(null)).analyse.unknown_location).toBe(1);
  });
});
