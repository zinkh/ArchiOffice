// Lecture des avis de résultats par l'API de recherche publique de TED (Tenders Electronic Daily,
// Office des publications de l'Union européenne, sans clé). Comme pour le BOAMP, le serveur lit
// lui-même l'avis officiel : l'avis est PUBLIC (tenant_id nul), jamais déposé par un cabinet.
//
// TED sert aux avis des AUTRES pays (Luxembourg, Belgique, Allemagne...). Les avis français
// au-dessus des seuils européens sont déjà au BOAMP (famille « JOUE ») : la France est donc
// refusée ici, pour ne pas compter deux fois le même marché.
//
// Ce que TED donne : acheteur, lauréat(s), offres reçues, critères. Plusieurs lauréats nommés sur un
// avis peuvent être les membres d'un groupement, des lauréats d'un accord-cadre ou, pour un concours,
// des prix : TED ne le distingue pas, l'avis le dit (avertissement) et aucun groupement n'est inventé.
import axios from 'axios';
import { AwardNoticeError } from './awardNoticeStore';
import type { AwardCriterion, AwardWinner, ParsedAwardNotice } from './awardNoticeParser';

export const TED_SEARCH_URL = 'https://api.ted.europa.eu/v3/notices/search';
const FETCH_TIMEOUT_MS = 30_000;
export const TED_PAGE_SIZE = 100;

export type TedNotice = Record<string, any>;
export type TedHttpPost = (url: string, body: Record<string, unknown>) => Promise<any>;

const defaultPost: TedHttpPost = async (url, body) => {
  const response = await axios.post(url, body, { timeout: FETCH_TIMEOUT_MS, headers: { Accept: 'application/json', 'Content-Type': 'application/json' } });
  return response.data;
};

/** Champs demandés : la liste des champs acceptés est fermée côté TED (un nom inconnu refuse toute la requête). */
export const TED_FIELDS = [
  'publication-number', 'notice-identifier', 'notice-type', 'publication-date', 'procedure-identifier', 'notice-title',
  'buyer-name', 'buyer-city', 'buyer-country', 'buyer-country-sub', 'buyer-legal-type',
  'winner-name', 'winner-city', 'winner-country', 'winner-size', 'winner-email', 'winner-decision-date',
  'classification-cpv', 'received-submissions-type-code', 'received-submissions-type-val',
  'award-criterion-name-lot', 'award-criterion-type-lot', 'award-criterion-number-weight-lot', 'award-criterion-number-lot',
] as const;

// ── Références ──────────────────────────────────────────────────────────────

const TED_NUMBER = /(?<![\d-])(\d{1,8}-20\d{2})(?![\d-])/;

/**
 * Numéro de publication TED (« 6631-2025 ») tiré d'un lien ted.europa.eu ou du numéro seul.
 * Seul ce numéro part vers l'API.
 */
export function parseTedReference(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const text = input.trim();
  if (!text || text.length > 600) return null;
  if (/^https?:\/\//i.test(text)) {
    let host = '';
    try { host = new URL(text).hostname.toLowerCase(); } catch { return null; }
    if (host !== 'ted.europa.eu' && !host.endsWith('.ted.europa.eu')) return null;
  }
  const match = text.match(TED_NUMBER);
  return match ? match[1] : null;
}

// ── Aides de lecture ────────────────────────────────────────────────────────

function list(value: any): any[] {
  if (value == null) return [];
  return Array.isArray(value) ? value : [value];
}

/** Valeur multilingue de TED (`{ fra: [...], eng: [...] }`) : langue préférée, sinon la première disponible. */
function localized(value: any, prefer: string[] = ['fra', 'eng']): string[] {
  if (value == null) return [];
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.map(String);
  if (typeof value !== 'object') return [];
  for (const lang of [...prefer, ...Object.keys(value)]) {
    const v = value[lang];
    if (v != null) return list(v).map(String);
  }
  return [];
}

function first(value: any): string | null {
  const s = localized(value)[0];
  return s && s.trim() ? s.trim() : null;
}

function isoDate(value: any): string | null {
  const m = String(list(value)[0] ?? '').match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
}

function numberOf(value: any): number | null {
  if (value == null || value === '') return null;
  const n = Number(String(value).replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

const NOTICE_TYPES: Record<string, string> = {
  'can-desg': 'Résultat de concours',
  'can-standard': "Avis d'attribution",
  'can-social': "Avis d'attribution (services sociaux)",
};
const LEGAL_FORMS: Record<string, string> = {
  'body-pl': 'Organisme de droit public', 'body-pl-cga': 'Organisme de droit public (autorité centrale)', 'body-pl-ra': 'Organisme de droit public (autorité régionale)',
  'body-pl-la': 'Organisme de droit public (autorité locale)', cga: 'Autorité gouvernementale centrale', ra: 'Autorité régionale', la: 'Autorité locale',
  'pub-undert': 'Entreprise publique', 'pub-undert-cga': 'Entreprise publique (autorité centrale)', 'pub-undert-la': 'Entreprise publique (autorité locale)', 'pub-undert-ra': 'Entreprise publique (autorité régionale)',
};
const CRITERION_TYPES: Record<string, string> = { quality: 'Qualité', price: 'Prix', cost: 'Coût' };

/**
 * Convertit un avis de résultats TED en avis. Les codes postaux ne sont jamais repris : ils sont
 * étrangers, et la veille en tire un département français (un code allemand 87719 donnerait le 87).
 */
export function tedNoticeToNotice(raw: TedNotice): ParsedAwardNotice {
  const idweb = first(raw?.['publication-number']);
  if (!idweb) throw new AwardNoticeError('Avis introuvable sur TED.', 404);
  if (list(raw['buyer-country'])[0] === 'FRA') throw new AwardNoticeError('Cet avis français est déjà couvert par le BOAMP : utilisez son numéro BOAMP.');
  const type = first(raw['notice-type']);
  if (!type || !(type in NOTICE_TYPES)) throw new AwardNoticeError("Cet avis TED n'est pas un avis de résultats ou d'attribution : seuls ceux-là nomment un lauréat.");

  const legal = first(raw['buyer-legal-type']);
  const names = localized(raw['winner-name']);
  const cities = list(raw['winner-city']).map(String);
  const sizes = list(raw['winner-size']).map(String);
  const emails = list(raw['winner-email']).map(String);
  const dates = list(raw['winner-decision-date']);
  const aligned = (arr: string[], i: number) => (arr.length === names.length ? arr[i] || null : null);

  const winners: AwardWinner[] = [];
  const seen = new Set<string>();
  names.forEach((rawName, i) => {
    const name = rawName.trim();
    const key = name.toLowerCase();
    if (!name || seen.has(key)) return;
    seen.add(key);
    winners.push({
      name, offerId: null, lot: null, chosenDate: isoDate(dates.length === names.length ? dates[i] : dates[0]), size: aligned(sizes, i),
      registration: null, address: null, city: aligned(cities, i), postalCode: null, nuts: null, email: aligned(emails, i), phone: null,
    });
  });

  let offersReceived: number | null = null;
  let smeOffers: number | null = null;
  const codes = list(raw['received-submissions-type-code']).map(String);
  const values = list(raw['received-submissions-type-val']);
  codes.forEach((code, i) => {
    const v = numberOf(values[i]);
    if (v == null) return;
    if (code === 'tenders' && offersReceived == null) offersReceived = v;
    if (code === 't-sme' && smeOffers == null) smeOffers = v;
  });

  const labels = localized(raw['award-criterion-name-lot']);
  const types = list(raw['award-criterion-type-lot']).map(String);
  const weightCodes = list(raw['award-criterion-number-weight-lot']).map(String);
  const weights = list(raw['award-criterion-number-lot']);
  const criteria: AwardCriterion[] = [];
  labels.forEach((label, i) => {
    if (!label.trim()) return;
    const weight = /^per/i.test(weightCodes[i] || '') ? numberOf(weights[i]) : null;
    criteria.push({ label: label.trim(), type: types[i] ? CRITERION_TYPES[types[i]] || types[i] : null, weight });
  });

  const warnings: string[] = [];
  if (!winners.length) warnings.push('Aucun lauréat désigné dans cet avis.');
  if (winners.length > 1) warnings.push(`${winners.length} lauréats nommés : groupement, accord-cadre ou prix de concours, TED ne le distingue pas.`);
  const total = criteria.reduce((sum, c) => sum + (c.weight ?? 0), 0);
  if (criteria.some(c => c.weight != null) && total !== 100) warnings.push(`La somme des pondérations lues (${total}) n'est pas 100 : à vérifier.`);

  return {
    idweb, noticeType: NOTICE_TYPES[type], noticeDate: isoDate(raw['publication-date']), procedureId: first(raw['procedure-identifier']), internalId: null,
    procedureType: null, title: first(raw['notice-title']), cpv: first(raw['classification-cpv']), nuts: first(raw['buyer-country-sub']), placeCity: null, placePostalCode: null,
    buyer: { name: first(raw['buyer-name']), legalForm: legal ? LEGAL_FORMS[legal] || legal : null, activity: null, city: first(raw['buyer-city']), postalCode: null, department: null, registration: null },
    criteria, winners, offersReceived, smeOffers, groupText: null, groupMembers: [], warnings,
  };
}

// ── Appels à l'API ──────────────────────────────────────────────────────────

function apiError(e: any): AwardNoticeError {
  const status = Number(e?.response?.status);
  if (status === 429) return new AwardNoticeError('TED limite temporairement les requêtes : réessayez dans quelques minutes.', 503);
  return new AwardNoticeError("L'API de TED est injoignable pour le moment : réessayez plus tard.", 502);
}

export async function fetchTedNotice(publicationNumber: string, post: TedHttpPost = defaultPost): Promise<TedNotice | null> {
  if (!/^\d{1,8}-20\d{2}$/.test(publicationNumber)) throw new AwardNoticeError('Numéro de publication TED invalide.');
  try {
    const data = await post(TED_SEARCH_URL, { query: `publication-number="${publicationNumber}"`, fields: [...TED_FIELDS], limit: 1, page: 1 });
    return list(data?.notices)[0] ?? null;
  } catch (e) { throw apiError(e); }
}

/** Avis de résultats d'après un lien ou un numéro TED : lecture de l'API officielle, rien n'est enregistré. */
export async function loadTedNotice(input: unknown, post: TedHttpPost = defaultPost): Promise<ParsedAwardNotice> {
  const ref = parseTedReference(input);
  if (!ref) throw new AwardNoticeError("Lien ou numéro TED invalide : collez l'adresse de l'avis ou son numéro (ex. 6631-2025).");
  const raw = await fetchTedNotice(ref, post);
  if (!raw) throw new AwardNoticeError(`Avis ${ref} introuvable sur TED.`, 404);
  return tedNoticeToNotice(raw);
}

export interface TedHistoryQuery {
  from: string;
  to: string;
  /** Pays de l'acheteur, code ISO à trois lettres (LUX, BEL, DEU...). La France est refusée : BOAMP. */
  country: string;
  offset?: number;
  limit?: number;
}

const COMPACT = (iso: string) => iso.replaceAll('-', '');

export function buildTedHistoryQuery(q: Pick<TedHistoryQuery, 'from' | 'to' | 'country'>): string {
  return [
    'notice-type IN (can-standard can-desg)',
    `buyer-country=${q.country}`,
    'classification-cpv=712*',
    `publication-date>=${COMPACT(q.from)}`,
    `publication-date<=${COMPACT(q.to)}`,
  ].join(' AND ');
}

/** Une page d'avis de résultats d'architecture et d'ingénierie (CPV 712) d'un pays, par numéro de publication croissant. */
export async function fetchTedHistoryPage(q: TedHistoryQuery, post: TedHttpPost = defaultPost): Promise<{ records: TedNotice[]; total: number }> {
  if (!/^[A-Z]{3}$/.test(q.country)) throw new AwardNoticeError('Pays invalide : code à trois lettres attendu (LUX, BEL, DEU...).');
  if (q.country === 'FRA') throw new AwardNoticeError('La France est couverte par le BOAMP : choisissez la source BOAMP.');
  const limit = Math.min(Math.max(Math.floor(q.limit ?? TED_PAGE_SIZE), 1), TED_PAGE_SIZE);
  const offset = Math.max(Math.floor(q.offset ?? 0), 0);
  try {
    const data = await post(TED_SEARCH_URL, {
      query: buildTedHistoryQuery(q), fields: [...TED_FIELDS], limit, page: Math.floor(offset / limit) + 1,
      sortField: 'publication-number', sortOrder: 'ASC',
    });
    return { records: list(data?.notices), total: Number(data?.totalNoticeCount) || 0 };
  } catch (e) { throw apiError(e); }
}
