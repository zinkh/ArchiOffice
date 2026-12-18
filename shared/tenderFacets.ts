export const choices: Record<string, string[]> = {
  works: ['newBuild', 'renovation', 'extension', 'restructuring'],
  mission: ['moe', 'amo', 'programming', 'diagnosis'],
  procedure: ['competition', 'mapa', 'negotiated', 'openCall'],
  owner: ['municipal', 'departmental', 'state', 'landlord', 'private'],
  position: ['lead', 'partner', 'subcontractor'],
  feature: ['bim', 'heritage', 're2020', 'occupied'],
  budget: ['under1', 'oneFive', 'fiveTen', 'overTen'],
};
export type Facets = Record<string, string>;
export function validFacets(input: unknown): input is Facets {
  return !!input && typeof input === 'object' && !Array.isArray(input) &&
    Object.entries(input).every(([key, value]) => Object.hasOwn(choices, key) &&
      typeof value === 'string' && (value === 'unknown' || choices[key].includes(value)));
}

type Source = {
  title?: string | null; client?: string; buyer_name?: string | null;
  type?: string; procedure_type?: string; construction_cost?: number; project_facets?: Facets | null;
};
function normalize(value = '') {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}
export function suggest(row: Source): Facets {
  const title = normalize(row.title || '');
  const buyer = normalize(row.client || row.buyer_name || '');
  const proc = normalize(row.type || row.procedure_type) + ' ' + title;
  const cost = Number(row.construction_cost);
  return {
    works: /extension|agrandissement/.test(title) ? 'extension' : /restructuration|transformation/.test(title) ? 'restructuring'
      : /rehabilitation|renovation|modernisation/.test(title) ? 'renovation' : /construction|neuf|neuve/.test(title) ? 'newBuild' : 'unknown',
    mission: /assistance.{0,25}ouvrage|\bamoa?\b/.test(title) ? 'amo' : /programmation/.test(title) ? 'programming'
      : /maitrise d.?(oe|œ)uvre|\bmoe\b/.test(title) ? 'moe' : /diagnostic/.test(title) ? 'diagnosis' : 'unknown',
    procedure: /concours/.test(proc) ? 'competition' : /mapa|adaptee/.test(proc) ? 'mapa'
      : /negoci/.test(proc) ? 'negotiated' : /appel d.offres ouvert|\bopen\b/.test(proc) ? 'openCall' : 'unknown',
    owner: /commune|mairie|ville de/.test(buyer) ? 'municipal' : /departement/.test(buyer) ? 'departmental'
      : /ministere|prefecture/.test(buyer) ? 'state' : /habitat|\b(oph|hlm)\b/.test(buyer) ? 'landlord' : 'unknown',
    position: 'unknown',
    feature: /\bbim\b/.test(title) ? 'bim' : /patrimoine|monument historique/.test(title) ? 'heritage'
      : /re ?2020/.test(title) ? 're2020' : /site occupe/.test(title) ? 'occupied' : 'unknown',
    budget: !(cost > 0) ? 'unknown' : cost < 1e6 ? 'under1' : cost < 5e6 ? 'oneFive' : cost < 1e7 ? 'fiveTen' : 'overTen',
  };
}
export function classify(row: Source) {
  return { ...suggest(row), ...row.project_facets };
}
export function matches(row: Source, filters: Facets) {
  if (!Object.keys(filters).length) return true;
  const values = classify(row);
  return Object.entries(filters).every(([key, value]) => values[key] === value);
}
