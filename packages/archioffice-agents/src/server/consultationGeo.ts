// Entreprises consultées (ACT) : fiche contact, département, région et analyse géographique.
//
// Fonctions pures, sauf le géocodeur qui est injecté (`Geocoder`). Aucune coordonnée n'est
// enregistrée en base (ni sur `projects` ni sur `contacts`) : on géocode l'adresse par la
// route interne `/api/address-search` (BAN), puis on mesure la distance à vol d'oiseau.
// Une entreprise sans adresse exploitable est « non géolocalisée » : elle n'est JAMAIS classée
// locale ou extérieure d'office.
import { norm, text, type Json } from './toolRequest.js';

export interface Point { lat: number; lon: number }
export interface GeocodeHit extends Point { precision: 'adresse' | 'commune'; score: number; label?: string }
export type Geocoder = (query: string) => Promise<GeocodeHit | null>;

export const DEFAULT_LOCAL_RADIUS_KM = 50;
export const MAX_GEOCODINGS = 120;
export const MIN_GEOCODE_SCORE = 0.5;

const R_TERRE_KM = 6371;
const rad = (d: number) => (d * Math.PI) / 180;

/** Distance à vol d'oiseau (haversine), en km, arrondie à 0,1. */
export function distanceKm(a: Point, b: Point): number {
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return Math.round(2 * R_TERRE_KM * Math.asin(Math.min(1, Math.sqrt(h))) * 10) / 10;
}

const REGIONS: Record<string, string> = {};
const region = (nom: string, deps: string[]) => deps.forEach(d => { REGIONS[d] = nom; });
region('Auvergne-Rhône-Alpes', ['01', '03', '07', '15', '26', '38', '42', '43', '63', '69', '73', '74']);
region('Bourgogne-Franche-Comté', ['21', '25', '39', '58', '70', '71', '89', '90']);
region('Bretagne', ['22', '29', '35', '56']);
region('Centre-Val de Loire', ['18', '28', '36', '37', '41', '45']);
region('Corse', ['2A', '2B']);
region('Grand Est', ['08', '10', '51', '52', '54', '55', '57', '67', '68', '88']);
region('Hauts-de-France', ['02', '59', '60', '62', '80']);
region('Île-de-France', ['75', '77', '78', '91', '92', '93', '94', '95']);
region('Normandie', ['14', '27', '50', '61', '76']);
region('Nouvelle-Aquitaine', ['16', '17', '19', '23', '24', '33', '40', '47', '64', '79', '86', '87']);
region('Occitanie', ['09', '11', '12', '30', '31', '32', '34', '46', '48', '65', '66', '81', '82']);
region('Pays de la Loire', ['44', '49', '53', '72', '85']);
region("Provence-Alpes-Côte d'Azur", ['04', '05', '06', '13', '83', '84']);

/** Département déduit du code postal ; `null` si le code n'est pas un code postal français. */
export function departementDepuisCodePostal(cp: unknown): string | null {
  const c = text(cp).replace(/\s/g, '');
  if (!/^\d{5}$/.test(c)) return null;
  if (c.startsWith('20')) return Number(c) < 20200 ? '2A' : '2B';
  if (c.startsWith('97') || c.startsWith('98')) return c.slice(0, 3);
  return c.slice(0, 2);
}

export function regionDepuisDepartement(dep: string | null): string | null {
  if (!dep) return null;
  if (dep.length === 3) return 'Outre-mer';
  return REGIONS[dep] ?? null;
}

export interface AdresseContact { adresse: string | null; code_postal: string | null; commune: string | null }

/** Adresse de travail d'abord, puis adresse principale de la fiche. */
export function adresseDuContact(c: Json | undefined): AdresseContact {
  if (!c) return { adresse: null, code_postal: null, commune: null };
  const pick = (...v: unknown[]) => v.map(text).find(Boolean) || null;
  return {
    adresse: pick(c.address_work_street, c.address),
    code_postal: pick(c.address_work_zip, c.zip),
    commune: pick(c.address_work_city, c.city),
  };
}

/** Phrase soumise au géocodeur, ou `null` quand rien d'exploitable (ni commune ni code postal). */
export function requeteGeocodage(a: AdresseContact): { query: string; precision: 'adresse' | 'commune' } | null {
  if (!a.code_postal && !a.commune) return null;
  const lieu = [a.code_postal, a.commune].filter(Boolean).join(' ');
  return a.adresse ? { query: `${a.adresse} ${lieu}`, precision: 'adresse' } : { query: lieu, precision: 'commune' };
}

/** Adresse du chantier : champs de l'affaire. */
export function adresseDuProjet(p: Json | undefined): { query: string | null } {
  if (!p) return { query: null };
  const rue = text(p.adresse_terrain) || text(p.address);
  const lieu = text(p.cp_ville_terrain);
  const q = [rue, lieu].filter(Boolean).join(' ').trim();
  return { query: q || null };
}

export type Localisation = 'locale' | 'exterieure' | 'non_geolocalisee';

export interface EntrepriseGeo {
  cle: string;
  nom: string;
  lots: string[];
  localisation: Localisation;
  distance_km: number | null;
  precision: 'adresse' | 'commune' | null;
  raison?: string;
}

/** Clé de dédoublonnage : SIRET, puis fiche contact, puis nom normalisé. */
export function cleEntreprise(e: Json, contact?: Json): string {
  const siret = text(contact?.siret).replace(/\s/g, '');
  if (/^\d{14}$/.test(siret)) return `siret:${siret}`;
  if (text(e.contact_id)) return `contact:${text(e.contact_id)}`;
  return `nom:${norm(e.nom)}`;
}

/** Exécute `fn` sur les éléments avec une concurrence bornée. */
async function enParallele<T, U>(items: T[], limite: number, fn: (x: T) => Promise<U>): Promise<U[]> {
  const out: U[] = new Array(items.length);
  let i = 0;
  const worker = async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]); } };
  await Promise.all(Array.from({ length: Math.min(limite, items.length) }, worker));
  return out;
}

export interface AnalyseInput {
  entreprises: Json[];
  contacts: Map<string, Json>;
  /** Libellé de chaque lot, par identifiant. */
  lotLabel: (id: string) => string;
  chantier: { query: string | null };
  rayonKm: number;
  geocoder: Geocoder;
}

export async function analyseGeographique(inp: AnalyseInput): Promise<{ analyse: Json; parEntreprise: Map<string, EntrepriseGeo> }> {
  const { entreprises, contacts, lotLabel, chantier, rayonKm, geocoder } = inp;
  // Une seule ligne par entreprise : les lots des doublons sont réunis.
  const uniques = new Map<string, { nom: string; contact?: Json; lotIds: Set<string>; ids: string[] }>();
  for (const e of entreprises) {
    const contact = text(e.contact_id) ? contacts.get(text(e.contact_id)) : undefined;
    const cle = cleEntreprise(e, contact);
    const u = uniques.get(cle) ?? { nom: text(e.nom), contact, lotIds: new Set<string>(), ids: [] };
    for (const l of e.lots_ids || []) u.lotIds.add(String(l));
    u.ids.push(String(e.id));
    uniques.set(cle, u);
  }

  const cache = new Map<string, Promise<GeocodeHit | null>>();
  let appels = 0;
  const geocoderUneFois = (q: string): Promise<GeocodeHit | null> => {
    const hit = cache.get(q);
    if (hit) return hit;
    if (appels >= MAX_GEOCODINGS) return Promise.resolve(null);
    appels++;
    const p = geocoder(q).catch(() => null);
    cache.set(q, p);
    return p;
  };

  const sansChantier = !chantier.query;
  const centre = chantier.query ? await geocoderUneFois(chantier.query) : null;
  const parEntreprise = new Map<string, EntrepriseGeo>();

  const cles = [...uniques.keys()];
  await enParallele(cles, 6, async cle => {
    const u = uniques.get(cle)!;
    const base = { cle, nom: u.nom, lots: [...u.lotIds].map(lotLabel), distance_km: null, precision: null } as const;
    const non = (raison: string): EntrepriseGeo => ({ ...base, localisation: 'non_geolocalisee', raison });
    if (!centre) { parEntreprise.set(cle, non(sansChantier ? 'adresse du chantier absente' : 'chantier non géolocalisable')); return; }
    if (!u.contact) { parEntreprise.set(cle, non('aucune fiche contact liée')); return; }
    const req = requeteGeocodage(adresseDuContact(u.contact));
    if (!req) { parEntreprise.set(cle, non('adresse absente de la fiche contact')); return; }
    const hit = await geocoderUneFois(req.query);
    if (!hit || (hit.lat === 0 && hit.lon === 0) || hit.score < MIN_GEOCODE_SCORE) { parEntreprise.set(cle, non('adresse non géocodable')); return; }
    const d = distanceKm(centre, hit);
    parEntreprise.set(cle, { ...base, localisation: d <= rayonKm ? 'locale' : 'exterieure', distance_km: d, precision: hit.precision });
  });

  const liste = cles.map(c => parEntreprise.get(c)!);
  const locales = liste.filter(e => e.localisation === 'locale');
  const exterieures = liste.filter(e => e.localisation === 'exterieure');
  const inconnues = liste.filter(e => e.localisation === 'non_geolocalisee');
  const localisees = locales.length + exterieures.length;
  const pct = (n: number, d: number) => (d ? Math.round((n / d) * 1000) / 10 : null);
  const distances = [...locales, ...exterieures].map(e => e.distance_km as number);

  const parLot = new Map<string, { lot: string; locales: number; exterieures: number; non_geolocalisees: number }>();
  for (const e of liste) for (const lot of e.lots.length ? e.lots : ['(sans lot)']) {
    const l = parLot.get(lot) ?? { lot, locales: 0, exterieures: 0, non_geolocalisees: 0 };
    if (e.localisation === 'locale') l.locales++; else if (e.localisation === 'exterieure') l.exterieures++; else l.non_geolocalisees++;
    parLot.set(lot, l);
  }

  const analyse: Json = {
    disponible: !!centre,
    ...(centre ? {} : { raison: sansChantier ? "adresse du chantier absente : aucune entreprise n'est classée" : 'adresse du chantier non géolocalisable : aucune entreprise n\'est classée' }),
    methode: "distance à vol d'oiseau (haversine) entre l'adresse du chantier et celle de la fiche contact, géocodage BAN ; aucune coordonnée n'est enregistrée",
    local_radius_km: rayonKm,
    total_unique_companies: liste.length,
    local_companies: locales.length,
    external_companies: exterieures.length,
    unknown_location: inconnues.length,
    local_percentage_of_total: pct(locales.length, liste.length),
    local_percentage_of_located: pct(locales.length, localisees),
    average_distance_km: distances.length ? Math.round((distances.reduce((a, b) => a + b, 0) / distances.length) * 10) / 10 : null,
    ventilation_par_lot: [...parLot.values()].sort((a, b) => a.lot.localeCompare(b.lot, 'fr', { numeric: true })),
    entreprises_non_geolocalisees: inconnues.map(e => ({ nom: e.nom, raison: e.raison })),
    ...(appels >= MAX_GEOCODINGS ? { avertissement: `plafond de ${MAX_GEOCODINGS} géocodages atteint, les entreprises restantes sont non géolocalisées` } : {}),
  };
  return { analyse, parEntreprise };
}

/** Détail de la fiche contact repris dans la liste (identité, localisation, coordonnées). */
export function detailContact(c: Json | undefined): Json | null {
  if (!c) return null;
  const a = adresseDuContact(c);
  const dep = departementDepuisCodePostal(a.code_postal);
  const pick = (...v: unknown[]) => v.map(text).find(Boolean) || null;
  return {
    raison_sociale: pick(c.company_name, c.name),
    siret: pick(c.siret),
    adresse: a.adresse,
    code_postal: a.code_postal,
    commune: a.commune,
    departement: dep,
    region: regionDepuisDepartement(dep),
    email: pick(c.email_work, c.email),
    telephone: pick(c.phone_work, c.phone_mobile, c.phone_main, c.phone),
  };
}
