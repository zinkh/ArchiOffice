// Photo de rue de l'adresse d'une affaire, montrée dans le bandeau de la fiche quand aucune image de couverture
// n'est saisie.
//
// Source : Panoramax (IGN et OpenStreetMap France), photos de rue sous licence ouverte, sans clé ni coût. Google
// Street View n'est pas utilisé : ses conditions interdisent d'associer ses images à une carte (la fiche montre
// le cadastre), et l'API exige une clé et un compte de facturation.
//
// Seules les coordonnées de l'adresse partent vers Panoramax. Le serveur choisit la photo ; le navigateur la
// charge et la recadre (src/lib/streetViewImage.ts), comme il charge les tuiles des cartes. Rien n'est écrit en base.
import { bearing } from '../src/lib/panoramaView';
import type { StreetView } from '../src/lib/streetView';

const PANORAMAX = 'https://api.panoramax.xyz';
const TIMEOUT_MS = 10_000;
/** En dessous, le géocodeur a deviné : mieux vaut aucune vue que la rue d'une autre commune. */
const MIN_GEOCODE_SCORE = 0.5;
/** Un simple nom de commune donnerait une photo prise au hasard devant la mairie. */
const PRECISE_TYPES = new Set(['housenumber', 'street', 'locality']);
/** À moins de 3 m du point, la direction du bâtiment n'a plus de sens. */
const DISTANCE_RANGE_M = '3-40';
const FLAT_FOV_TOLERANCE_DEG = 60;

const CACHE_TTL_MS = 24 * 60 * 60_000;
const CACHE_MAX_ENTRIES = 500;

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

interface Point { lon: number; lat: number }

const cache = new Map<string, { expiresAt: number; view: StreetView | null }>();

export function clearStreetViewCache(): void { cache.clear(); }

async function getJson(url: string): Promise<any> {
  const res = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`${new URL(url).hostname} a répondu ${res.status}`);
  return res.json();
}

const isHttps = (url: unknown): url is string => typeof url === 'string' && url.startsWith('https://');

async function geocode(address: string): Promise<Point | null> {
  const json = await getJson(`https://data.geopf.fr/geocodage/search/?q=${encodeURIComponent(address)}&limit=1`);
  const feature = json?.features?.[0];
  const [lon, lat] = feature?.geometry?.coordinates ?? [];
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) return null;
  if (!PRECISE_TYPES.has(feature.properties?.type) || !(feature.properties?.score >= MIN_GEOCODE_SCORE)) return null;
  return { lon, lat };
}

async function findPicture(place: Point): Promise<any | null> {
  const params = new URLSearchParams({
    place_position: `${place.lon},${place.lat}`,
    place_distance: DISTANCE_RANGE_M,
    place_fov_tolerance: String(FLAT_FOV_TOLERANCE_DEG),
    limit: '1',
  });
  // Sans tri demandé, Panoramax rend la photo la plus proche d'abord.
  const item = (await getJson(`${PANORAMAX}/api/search?${params}`))?.features?.[0];
  return item && UUID.test(item.id) && isHttps(item.assets?.sd?.href) ? item : null;
}

function tilesOf(item: any): StreetView['tiles'] {
  const template = item.asset_templates?.tiles?.href;
  const set: any = Object.values(item.properties?.['tiles:tile_matrix_sets'] ?? {})[0];
  const { tileWidth, tileHeight, matrixWidth: cols, matrixHeight: rows } = set?.tileMatrix?.[0] ?? {};
  const valid = isHttps(template) && template.includes('{TileCol}') && template.includes('{TileRow}')
    && [tileWidth, tileHeight, cols, rows].every(n => Number.isFinite(n) && n > 0);
  return valid ? { template, tileWidth, tileHeight, cols, rows } : null;
}

function toStreetView(item: any, place: Point): StreetView {
  const props = item.properties ?? {};
  const [lon, lat] = item.geometry.coordinates;
  const isPanorama = Number(props['pers:interior_orientation']?.field_of_view) === 360;
  return {
    kind: isPanorama ? 'panorama' : 'photo',
    imageUrl: item.assets.sd.href,
    yaw: isPanorama ? bearing({ lon, lat }, place) - (Number(props['view:azimuth']) || 0) : 0,
    tiles: isPanorama ? tilesOf(item) : null,
    takenAt: props.datetime ?? null,
    producer: props['geovisio:producer'] ?? item.providers?.[0]?.name ?? null,
    license: props.license ?? null,
    sourceUrl: `${PANORAMAX}/#focus=pic&pic=${item.id}`,
  };
}

/** Photo de rue d'une adresse ; `null` si aucune ne la montre. Une panne lève et n'est pas mise en cache. */
export async function streetViewFor(address: string): Promise<StreetView | null> {
  const key = address.trim().toLowerCase();
  const hit = cache.get(key);
  if (hit && hit.expiresAt > Date.now()) return hit.view;
  const place = await geocode(address.trim());
  const item = place && await findPicture(place);
  const view = place && item ? toStreetView(item, place) : null;
  cache.delete(key);
  cache.set(key, { expiresAt: Date.now() + CACHE_TTL_MS, view });
  while (cache.size > CACHE_MAX_ENTRIES) cache.delete(cache.keys().next().value!);
  return view;
}
