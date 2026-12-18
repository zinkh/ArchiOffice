// Lecture des avis de résultats par l'API ouverte du BOAMP (jeu de données « boamp »,
// OpenDataSoft, sans clé). Le serveur lit lui-même l'avis officiel : son contenu ne vient
// jamais d'un cabinet, d'où des avis PUBLICS (tenant_id nul), partagés entre cabinets.
//
// Deux formats d'avis coexistent dans le champ `donnees` :
//   - eForms (depuis fin 2023) : racine `EFORMS`, organisations et lots liés par identifiants ;
//   - ancien format (Boamp_v230.xsd et voisins) : `IDENTITE`, `OBJET`, `ATTRIBUTION.DECISION[]`.
// À défaut des deux, on retombe sur les champs à plat (acheteur, titulaires, département).
// Seul le groupement lauréat d'un avis eForms est décrit en texte libre : il passe par
// `parseGroupMembers`, comme pour un PDF, et reste à valider par une personne.
import axios from 'axios';
import { AwardNoticeError } from './awardNoticeStore';
import { classifyGroupMember, parseGroupMembers, type AwardCriterion, type AwardWinner, type ParsedAwardNotice } from './awardNoticeParser';

export const BOAMP_RECORDS_URL = 'https://boamp-datadila.opendatasoft.com/api/explore/v2.1/catalog/datasets/boamp/records';

const FETCH_TIMEOUT_MS = 25_000;
/** Limite d'une page de l'API Explore v2.1. */
export const BOAMP_PAGE_SIZE = 100;
/** Descripteur BOAMP « Maîtrise d'œuvre ». */
export const BOAMP_DESCRIPTOR_MOE = '197';

export type BoampRecord = Record<string, any>;
export type BoampHttpGet = (url: string, params: Record<string, string | number>) => Promise<any>;

const defaultGet: BoampHttpGet = async (url, params) => {
  const response = await axios.get(url, { params, timeout: FETCH_TIMEOUT_MS, headers: { Accept: 'application/json' } });
  return response.data;
};

// ── Référence d'un avis ─────────────────────────────────────────────────────

/**
 * Numéro d'annonce (« 26-116815 ») tiré d'un lien BOAMP (`?q=idweb:"26-116815"`,
 * `?q=idweb:26-116815`) ou du numéro seul. Rien d'autre n'est accepté : le numéro est
 * la seule chose qui part vers l'API, jamais l'adresse fournie.
 */
export function parseBoampReference(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const text = input.trim();
  if (!text || text.length > 600) return null;
  let decoded = text;
  try { decoded = decodeURIComponent(text); } catch { /* adresse mal encodée : on garde le texte brut */ }
  if (/^https?:\/\//i.test(decoded)) {
    let host = '';
    try { host = new URL(decoded).hostname.toLowerCase(); } catch { return null; }
    if (host !== 'boamp.fr' && !host.endsWith('.boamp.fr')) return null;
  }
  const match = decoded.match(/(?:idweb\s*[:=]\s*["']?|^["']?)(\d{2}-\d{1,8})(?!\d)/i) || decoded.match(/\b(\d{2}-\d{1,8})\b/);
  return match ? match[1] : null;
}

// ── Aides de lecture ────────────────────────────────────────────────────────

function arr<T = any>(value: T | T[] | null | undefined): T[] {
  if (value == null) return [];
  return Array.isArray(value) ? value : [value];
}

/** Texte d'un nœud JSON issu de XML : chaîne, nombre ou `{ '#text': ... }`. */
function txt(node: any): string | null {
  if (node == null) return null;
  if (typeof node === 'string') return node.trim() || null;
  if (typeof node === 'number' || typeof node === 'boolean') return String(node);
  if (typeof node === 'object' && '#text' in node) return txt(node['#text']);
  return null;
}

function num(node: any): number | null {
  const s = txt(node);
  if (s == null) return null;
  const n = Number(s.replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

function isoDate(value: any): string | null {
  const s = txt(value);
  const m = s?.match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
}

function flatList(value: any): string[] {
  if (value == null) return [];
  if (Array.isArray(value)) return value.map(v => String(v).trim()).filter(Boolean);
  const s = String(value).trim();
  if (s.startsWith('[')) { try { return flatList(JSON.parse(s)); } catch { /* texte brut */ } }
  return s ? [s] : [];
}

function parseDonnees(record: BoampRecord): any {
  const raw = record.donnees;
  if (!raw) return null;
  if (typeof raw === 'object') return raw;
  try { return JSON.parse(String(raw)); } catch { return null; }
}

function noticeTypeOf(record: BoampRecord): string | null {
  return [txt(record.nature_libelle), txt(record.sousnature_libelle)].filter(Boolean).join(' : ') || null;
}

function emptyNotice(record: BoampRecord): ParsedAwardNotice {
  return {
    idweb: txt(record.idweb), noticeType: noticeTypeOf(record), noticeDate: isoDate(record.dateparution), procedureId: null, internalId: null,
    procedureType: txt(record.procedure_libelle), title: txt(record.objet), cpv: null, nuts: null, placeCity: null, placePostalCode: null,
    buyer: { name: txt(record.nomacheteur), legalForm: null, activity: null, city: null, postalCode: null, department: flatList(record.code_departement)[0] ?? null, registration: null },
    criteria: [], winners: [], offersReceived: null, smeOffers: null, groupText: null, groupMembers: [], warnings: [],
  };
}

function emptyWinner(name: string): AwardWinner {
  return { name, offerId: null, lot: null, chosenDate: null, size: null, registration: null, address: null, city: null, postalCode: null, nuts: null, email: null, phone: null };
}

const LEGAL_FORMS: Record<string, string> = {
  'body-pl': 'Organisme de droit public', cga: 'Autorité gouvernementale centrale', ra: 'Autorité régionale', la: 'Autorité locale',
  'pub-undert': 'Entreprise publique', 'org-sub': 'Organisation subventionnée par un pouvoir adjudicateur', 'org-sub-cga': 'Organisation subventionnée par une autorité centrale',
  'org-sub-la': 'Organisation subventionnée par une autorité locale', 'org-sub-ra': 'Organisation subventionnée par une autorité régionale', 'int-org': 'Organisation internationale',
};
const ACTIVITIES: Record<string, string> = {
  gen_pub: 'Services publics généraux', 'gen-pub': 'Services publics généraux', defence: 'Défense', 'pub-os': 'Ordre et sécurité publics', env: 'Environnement',
  'econ-aff': 'Affaires économiques et financières', health: 'Santé', 'hc-am': 'Logement et équipements collectifs', 'recr-cult': 'Loisirs, culture et religion', educ: 'Éducation', 'soc-pro': 'Protection sociale',
};
const CRITERION_TYPES: Record<string, string> = { quality: 'Qualité', price: 'Prix', cost: 'Coût' };

// ── Format eForms ───────────────────────────────────────────────────────────

interface EformsOrg { name: string | null; city: string | null; postalCode: string | null; nuts: string | null; address: string | null; registration: string | null; size: string | null; email: string | null; phone: string | null }

function eformsOrganizations(ext: any): Map<string, EformsOrg> {
  const map = new Map<string, EformsOrg>();
  for (const org of arr(ext?.['efac:Organizations']?.['efac:Organization'])) {
    const company = org?.['efac:Company'];
    const id = txt(company?.['cac:PartyIdentification']?.['cbc:ID']);
    if (!id) continue;
    const address = company?.['cac:PostalAddress'];
    const street = [txt(address?.['cbc:StreetName']), txt(address?.['cbc:AdditionalStreetName'])].filter(Boolean).join(', ');
    map.set(id, {
      name: txt(company?.['cac:PartyName']?.['cbc:Name']),
      city: txt(address?.['cbc:CityName']),
      postalCode: txt(address?.['cbc:PostalZone']),
      nuts: txt(address?.['cbc:CountrySubentityCode']),
      address: street || null,
      registration: txt(company?.['cac:PartyLegalEntity']?.['cbc:CompanyID']),
      size: txt(company?.['efbc:CompanySizeCode']),
      email: txt(company?.['cac:Contact']?.['cbc:ElectronicMail']),
      phone: txt(company?.['cac:Contact']?.['cbc:Telephone']),
    });
  }
  return map;
}

function eformsExtension(root: any): any {
  for (const ext of arr(root?.['ext:UBLExtensions']?.['ext:UBLExtension'])) {
    const content = ext?.['ext:ExtensionContent']?.['efext:EformsExtension'];
    if (content) return content;
  }
  return null;
}

function eformsCriteria(lot: any): AwardCriterion[] {
  const out: AwardCriterion[] = [];
  for (const awarding of arr(lot?.['cac:TenderingTerms']?.['cac:AwardingTerms']?.['cac:AwardingCriterion'])) {
    for (const c of arr(awarding?.['cac:SubordinateAwardingCriterion'])) {
      const label = txt(c?.['cbc:Description']);
      if (!label) continue;
      let weight: number | null = null;
      for (const e of arr(c?.['ext:UBLExtensions']?.['ext:UBLExtension'])) {
        const w = num(e?.['ext:ExtensionContent']?.['efext:EformsExtension']?.['efac:AwardCriterionParameter']?.['efbc:ParameterNumeric']);
        if (w != null) weight = w;
      }
      const type = txt(c?.['cbc:AwardingCriterionTypeCode']);
      out.push({ label, type: type ? CRITERION_TYPES[type] || type : null, weight });
    }
  }
  return out;
}

function mapEforms(record: BoampRecord, root: any): ParsedAwardNotice {
  const out = emptyNotice(record);
  const ext = eformsExtension(root);
  const orgs = eformsOrganizations(ext);
  const result = ext?.['efac:NoticeResult'];

  out.procedureId = txt(root?.['cbc:ContractFolderID']);
  out.noticeDate = out.noticeDate || isoDate(root?.['cbc:IssueDate']);
  const project = root?.['cac:ProcurementProject'];
  out.title = txt(project?.['cbc:Name']) || out.title;
  out.internalId = txt(project?.['cbc:ID']);
  out.cpv = txt(project?.['cac:MainCommodityClassification']?.['cbc:ItemClassificationCode']);
  out.nuts = txt(project?.['cac:RealizedLocation']?.['cac:Address']?.['cbc:CountrySubentityCode']);

  const lot = arr(root?.['cac:ProcurementProjectLot'])[0];
  const lotAddress = lot?.['cac:ProcurementProject']?.['cac:RealizedLocation']?.['cac:Address'];
  out.placeCity = txt(lotAddress?.['cbc:CityName']);
  out.placePostalCode = txt(lotAddress?.['cbc:PostalZone']);
  out.criteria = eformsCriteria(lot);

  const party = root?.['cac:ContractingParty'];
  const buyer = orgs.get(txt(party?.['cac:Party']?.['cac:PartyIdentification']?.['cbc:ID']) || '');
  if (buyer) {
    out.buyer.name = buyer.name || out.buyer.name;
    out.buyer.city = buyer.city;
    out.buyer.postalCode = buyer.postalCode;
    out.buyer.registration = buyer.registration;
  }
  const legal = txt(party?.['cac:ContractingPartyType']?.['cbc:PartyTypeCode']);
  const activity = txt(party?.['cac:ContractingActivity']?.['cbc:ActivityTypeCode']);
  out.buyer.legalForm = legal ? LEGAL_FORMS[legal] || legal : null;
  out.buyer.activity = activity ? ACTIVITIES[activity] || activity : null;

  const note = txt(project?.['cbc:Note']);
  if (note && /groupement|membres/i.test(note)) out.groupText = note;
  out.groupMembers = parseGroupMembers(out.groupText);

  // Lauréats : un résultat de lot « selec-w » renvoie à une offre, puis à un groupement d'opérateurs.
  const tenders = new Map<string, any>();
  for (const t of arr(result?.['efac:LotTender'])) { const id = txt(t?.['cbc:ID']); if (id) tenders.set(id, t); }
  const parties = new Map<string, string[]>();
  for (const p of arr(result?.['efac:TenderingParty'])) {
    const id = txt(p?.['cbc:ID']);
    if (id) parties.set(id, arr(p?.['efac:Tenderer']).map(t => txt(t?.['cbc:ID']) || '').filter(Boolean));
  }
  const contracts = new Map<string, any>();
  for (const c of arr(result?.['efac:SettledContract'])) { const id = txt(c?.['cbc:ID']); if (id) contracts.set(id, c); }

  const selected = arr(result?.['efac:LotResult']).filter(r => txt(r?.['cbc:TenderResultCode']) === 'selec-w');
  const seen = new Set<string>();
  for (const lr of selected) {
    const tender = tenders.get(txt(arr(lr?.['efac:LotTender'])[0]?.['cbc:ID']) || '');
    const orgIds = parties.get(txt(tender?.['efac:TenderingParty']?.['cbc:ID']) || '') || [];
    const members = orgIds.map(id => orgs.get(id)).filter((o): o is EformsOrg => !!o && !!o.name);
    if (!members.length) continue;
    const lead = members[0];
    const lotId = txt(arr(lr?.['efac:TenderLot'])[0]?.['cbc:ID']);
    const key = `${lotId}|${lead.name}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const contract = contracts.get(txt(arr(lr?.['efac:SettledContract'])[0]?.['cbc:ID']) || '');
    const w = emptyWinner(lead.name as string);
    w.offerId = txt(tender?.['cbc:ID']);
    w.lot = lotId;
    w.chosenDate = isoDate(contract?.['cbc:AwardDate']);
    w.size = lead.size;
    w.registration = lead.registration;
    w.address = lead.address;
    w.city = lead.city;
    w.postalCode = lead.postalCode;
    w.nuts = lead.nuts;
    w.email = lead.email;
    w.phone = lead.phone;
    out.winners.push(w);
    // Un groupement déclaré en plusieurs opérateurs vaut liste de membres, sauf texte libre déjà lu.
    if (!out.groupMembers.length && members.length > 1) {
      out.groupMembers = members.map((m, i) => ({ name: m.name as string, isMandataire: i === 0, role: classifyGroupMember(m.name as string) }));
    }
    for (const stat of arr(lr?.['efac:ReceivedSubmissionsStatistics'])) {
      const code = txt(stat?.['efbc:StatisticsCode']);
      const value = num(stat?.['efbc:StatisticsNumeric']);
      if (value == null) continue;
      if (code === 'tenders' && out.offersReceived == null) out.offersReceived = value;
      if (code === 't-sme' && out.smeOffers == null) out.smeOffers = value;
    }
  }
  if (!out.winners.length) out.warnings.push('Aucun lauréat désigné dans cet avis.');
  if (out.winners.length && out.groupText && !out.groupMembers.length) out.warnings.push("Le groupement lauréat est décrit mais n'a pas pu être découpé : à saisir à la main.");
  const total = out.criteria.reduce((sum, c) => sum + (c.weight ?? 0), 0);
  if (out.criteria.length && total !== 100) out.warnings.push(`La somme des pondérations lues (${total}) n'est pas 100 : à vérifier.`);
  return out;
}

// ── Ancien format ───────────────────────────────────────────────────────────

function mapLegacy(record: BoampRecord, data: any): ParsedAwardNotice {
  const out = emptyNotice(record);
  const identity = data?.IDENTITE;
  const object = data?.OBJET;
  out.buyer.name = txt(identity?.DENOMINATION) || out.buyer.name;
  out.buyer.city = txt(identity?.VILLE);
  out.buyer.postalCode = txt(identity?.CP);
  out.title = txt(object?.TITRE_MARCHE) || out.title;
  out.internalId = txt(object?.REF_MARCHE);
  out.cpv = txt(object?.CPV?.PRINCIPAL);
  out.nuts = txt(identity?.ADJUDICATEUR_NUTS);

  for (const decision of arr(data?.ATTRIBUTION?.DECISION)) {
    const info = decision?.RENSEIGNEMENT;
    const offers = num(info?.NB_OFFRE_RECU);
    if (offers != null) out.offersReceived = Math.max(out.offersReceived ?? 0, offers);
    for (const holder of arr(decision?.TITULAIRE)) {
      const name = txt(holder?.DENOMINATION);
      if (!name) continue;
      const w = emptyWinner(name);
      w.lot = txt(decision?.NUM_LOT) || txt(decision?.NUM_MARCHE);
      w.chosenDate = isoDate(info?.DATE_ATTRIBUTION);
      w.address = txt(holder?.ADRESSE);
      w.city = txt(holder?.VILLE);
      w.postalCode = txt(holder?.CP);
      w.nuts = txt(holder?.CODE_NUTS);
      w.email = txt(holder?.MEL);
      w.phone = txt(holder?.TEL);
      if (holder && typeof holder === 'object' && 'PME_OUI' in holder) w.size = 'sme';
      out.winners.push(w);
    }
  }
  out.warnings.push("Avis au format ancien : le groupement lauréat n'y est pas détaillé.");
  return out;
}

/**
 * Convertit un enregistrement de l'API BOAMP en avis. Refuse ce qui n'est pas un avis de
 * résultat : une annonce de consultation n'a pas de lauréat.
 */
export function boampRecordToNotice(record: BoampRecord): ParsedAwardNotice {
  if (!record || typeof record !== 'object' || !txt(record.idweb)) throw new AwardNoticeError('Avis introuvable au BOAMP.', 404);
  if (String(record.nature || '').toUpperCase() !== 'ATTRIBUTION') {
    throw new AwardNoticeError("Cet avis n'est pas un avis de résultats ou d'attribution : seuls ceux-là nomment un lauréat.");
  }
  const data = parseDonnees(record);
  const eformsRoot = data?.EFORMS && typeof data.EFORMS === 'object' ? Object.values(data.EFORMS)[0] : null;
  let out: ParsedAwardNotice;
  if (eformsRoot) out = mapEforms(record, eformsRoot);
  else if (data?.ATTRIBUTION || data?.IDENTITE) out = mapLegacy(record, data);
  else out = emptyNotice(record);
  // Contenu détaillé absent ou sans lauréat : on reprend les titulaires des champs résumés de l'avis.
  if (!out.winners.length && flatList(record.titulaire).length) {
    out.winners = flatList(record.titulaire).map(emptyWinner);
    out.warnings.push("Titulaires repris des champs résumés de l'avis.");
  }
  return out;
}

// ── Appels à l'API ──────────────────────────────────────────────────────────

function apiError(e: any): AwardNoticeError {
  const status = Number(e?.response?.status);
  if (status === 429) return new AwardNoticeError('Le BOAMP limite temporairement les requêtes : réessayez dans quelques minutes.', 503);
  return new AwardNoticeError("L'API du BOAMP est injoignable pour le moment : réessayez plus tard.", 502);
}

export async function fetchBoampRecord(idweb: string, get: BoampHttpGet = defaultGet): Promise<BoampRecord | null> {
  if (!/^\d{2}-\d{1,8}$/.test(idweb)) throw new AwardNoticeError("Numéro d'annonce invalide.");
  try {
    const data = await get(BOAMP_RECORDS_URL, { where: `idweb="${idweb}"`, limit: 1 });
    return arr<BoampRecord>(data?.results)[0] ?? null;
  } catch (e) { throw apiError(e); }
}

export interface BoampHistoryQuery {
  from: string;
  to: string;
  /** Département de publication ("54", "2A"…). Vide : toute la France. */
  department?: string | null;
  offset?: number;
  limit?: number;
}

export function buildHistoryWhere(q: Pick<BoampHistoryQuery, 'from' | 'to' | 'department'>): string {
  const clauses = [`nature="ATTRIBUTION"`, `descripteur_code="${BOAMP_DESCRIPTOR_MOE}"`, `dateparution>="${q.from}"`, `dateparution<="${q.to}"`];
  if (q.department) {
    const terms = q.department.split(',').map(code => `code_departement="${code}"`);
    clauses.push(terms.length === 1 ? terms[0] : `(${terms.join(' OR ')})`);
  }
  return clauses.join(' AND ');
}

/** Une page d'avis de résultats de maîtrise d'œuvre, du plus ancien au plus récent (ordre stable pour reprendre). */
export async function fetchBoampHistoryPage(q: BoampHistoryQuery, get: BoampHttpGet = defaultGet): Promise<{ records: BoampRecord[]; total: number }> {
  const limit = Math.min(Math.max(Math.floor(q.limit ?? BOAMP_PAGE_SIZE), 1), BOAMP_PAGE_SIZE);
  const offset = Math.max(Math.floor(q.offset ?? 0), 0);
  try {
    const data = await get(BOAMP_RECORDS_URL, { where: buildHistoryWhere(q), order_by: 'dateparution, idweb', limit, offset });
    return { records: arr<BoampRecord>(data?.results), total: Number(data?.total_count) || 0 };
  } catch (e) { throw apiError(e); }
}

/** Avis de résultats d'après un lien ou un numéro BOAMP : lecture de l'API officielle, rien n'est enregistré. */
export async function loadBoampNotice(input: unknown, get: BoampHttpGet = defaultGet): Promise<ParsedAwardNotice> {
  const idweb = parseBoampReference(input);
  if (!idweb) throw new AwardNoticeError("Lien ou numéro d'annonce BOAMP invalide : collez l'adresse de l'avis ou son numéro (ex. 26-116815).");
  const record = await fetchBoampRecord(idweb, get);
  if (!record) throw new AwardNoticeError(`Avis ${idweb} introuvable au BOAMP.`, 404);
  return boampRecordToNotice(record);
}
