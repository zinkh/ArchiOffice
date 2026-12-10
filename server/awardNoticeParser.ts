// Lecture déterministe d'un avis de résultats (concours, attribution) publié au BOAMP,
// à partir du texte de son extrait PDF. Aucune IA : les libellés du formulaire sont fixes.
// Seul le texte libre du groupement lauréat demande une interprétation (voir
// `parseGroupMembers`), et son résultat reste à valider par une personne.
// Fixture de référence : tests/fixtures/avis-26-116815.txt.

export type GroupRole = 'architecte' | 'bet' | 'structure' | 'fluides' | 'acoustique' | 'economie' | 'paysage' | 'autre';

export interface AwardCriterion {
  label: string;
  type: string | null;
  weight: number | null;
}

export interface AwardGroupMember {
  name: string;
  isMandataire: boolean;
  role: GroupRole;
}

export interface AwardWinner {
  name: string;
  offerId: string | null;
  lot: string | null;
  chosenDate: string | null;
  size: string | null;
  registration: string | null;
  address: string | null;
  city: string | null;
  postalCode: string | null;
  nuts: string | null;
  email: string | null;
  phone: string | null;
}

export interface ParsedAwardNotice {
  idweb: string | null;
  noticeType: string | null;
  noticeDate: string | null;
  procedureId: string | null;
  internalId: string | null;
  procedureType: string | null;
  title: string | null;
  cpv: string | null;
  nuts: string | null;
  placeCity: string | null;
  placePostalCode: string | null;
  buyer: {
    name: string | null;
    legalForm: string | null;
    activity: string | null;
    city: string | null;
    postalCode: string | null;
    department: string | null;
    registration: string | null;
  };
  criteria: AwardCriterion[];
  winners: AwardWinner[];
  offersReceived: number | null;
  smeOffers: number | null;
  groupText: string | null;
  groupMembers: AwardGroupMember[];
  warnings: string[];
}

// ── Noms d'entreprises ──────────────────────────────────────────────────────

function stripAccents(value: string): string {
  return value.normalize('NFD').replace(/[̀-ͯ]/g, '');
}

const LEGAL_TOKENS = new Set(['sas', 'sasu', 'sarl', 'sa', 'eurl', 'selarl', 'sci', 'snc', 'scp', 'groupement']);

/** Clé de rapprochement : sans casse, accents, ponctuation ni forme juridique. */
export function normalizeCompanyName(name: string): string {
  const base = stripAccents(name).toLowerCase().replace(/\./g, '').replace(/[^a-z0-9]+/g, ' ');
  return base.split(' ').filter(tok => tok && !LEGAL_TOKENS.has(tok)).join(' ');
}

// ── Groupement lauréat (texte libre) ────────────────────────────────────────

/** Classement indicatif d'un membre du groupement d'après son nom. À valider par une personne. */
export function classifyGroupMember(name: string): GroupRole {
  const n = stripAccents(name).toLowerCase();
  if (/acoust/.test(n)) return 'acoustique';
  if (/econom|metreur/.test(n)) return 'economie';
  if (/paysag/.test(n)) return 'paysage';
  if (/structure|beton/.test(n)) return 'structure';
  if (/fluide|thermi|energi|\bcvc\b/.test(n)) return 'fluides';
  if (/architect|atelier|agence|\barchi\b/.test(n)) return 'architecte';
  if (/\bbet\b|egis|ingenier|etudes|consulting|conseil|engineering|process/.test(n)) return 'bet';
  return 'autre';
}

/**
 * Découpe « Le groupement lauréat est composé des membres suivants : A (mandataire), B, C ».
 * On ne coupe que sur les virgules et points-virgules : « Egis Industrie Et Process »
 * contient un « Et » qui fait partie du nom.
 */
export function parseGroupMembers(text: string | null | undefined): AwardGroupMember[] {
  if (!text) return [];
  const match = text.match(/(?:suivants|compos[ée][^:]*|constitu[ée][^:]*)\s*:\s*(.+)$/is);
  if (!match) return [];
  const members: AwardGroupMember[] = [];
  for (const raw of match[1].split(/\s*[,;]\s*(?![^()]*\))/)) {
    const isMandataire = /\(\s*mandataire\s*\)/i.test(raw);
    const name = raw.replace(/\(\s*mandataire\s*\)/i, '').replace(/[.\s]+$/, '').replace(/\s+/g, ' ').trim();
    if (name) members.push({ name, isMandataire, role: classifyGroupMember(name) });
  }
  return members;
}

// ── Lecture des libellés du formulaire ──────────────────────────────────────

const LABELS: Array<[string, string]> = [
  ['dept_pub', 'D[ée]partement\\(s\\) de publication'],
  ['nom_officiel', 'Nom officiel'],
  ['forme_juridique', "Forme juridique de l'acheteur"],
  ['activite', 'Activit[ée] du pouvoir adjudicateur'],
  ['titre', 'Titre'],
  ['description', 'Description'],
  ['id_procedure', 'Identifiant de la proc[ée]dure'],
  ['id_interne', 'Identifiant interne'],
  ['type_procedure', 'Type de proc[ée]dure'],
  ['nature', 'Nature du march[ée]'],
  ['cpv', 'Nomenclature principale \\(\\s*cpv\\s*\\)'],
  ['cpv_sup', 'Nomenclature suppl[ée]mentaire \\(\\s*cpv\\s*\\)'],
  ['nuts', 'Subdivision pays \\(NUTS\\)'],
  ['pays', 'Pays'],
  ['infos_compl', 'Informations compl[ée]mentaires'],
  ['base_juridique', 'Base juridique'],
  ['ville', 'Ville'],
  ['code_postal', 'Code postal'],
  ['critere', 'Crit[èe]re'],
  ['type', 'Type'],
  ['categorie_critere', "Cat[ée]gorie du crit[èe]re d'attribution seuil"],
  ['poids', "Nombre crit[èe]re d'attribution"],
  ['recours', 'Organisation charg[ée]e des proc[ée]dures de recours'],
  ['recours_precisions', "Organisation qui fournit des pr[ée]cisions concernant l'introduction des recours"],
  ['laureat', 'Laur[ée]at'],
  ['offre', 'Offre'],
  ['id_offre', "Identifiant de l'offre"],
  ['id_lot', 'Identifiant du lot ou groupe de lots'],
  ['variante', "L'offre est une variante"],
  ['infos_marche', 'Informations relatives au march[ée]'],
  ['date_choix', 'Date [àa] laquelle le laur[ée]at a [ée]t[ée] choisi'],
  ['soumissions_recues', 'Offres ou demandes de participation re[çc]ues'],
  ['type_soumissions', 'Type de soumissions re[çc]ues'],
  ['nombre_offres', "Nombre d'offres ou de demandes de participation re[çc]ues"],
  ['taille', "Taille de l'op[ée]rateur [ée]conomique"],
  ['num_enregistrement', "Num[ée]ro d'enregistrement"],
  ['adresse_postale', 'Adresse postale'],
  ['point_contact', 'Point de contact'],
  ['email', 'Adresse [ée]lectronique'],
  ['telephone', 'T[ée]l[ée]phone'],
  ['fax', 'T[ée]l[ée]copieur'],
  ['url', 'Adresse internet'],
  ['profil_acheteur', "Profil de l'acheteur"],
  ['roles', 'R[ôo]les de cette organisation'],
  ['nationalite', 'Nationalit[ée] du propri[ée]taire'],
  ['laureat_lots', 'Laur[ée]at de ces lots'],
  ['infos_avis', "Informations relatives [àa] l'avis"],
  ['id_avis', "Identifiant/version de l'avis"],
  ['type_formulaire', 'Type de formulaire'],
  ['type_avis', "Type d'avis"],
  ['date_envoi_avis', "Date d'envoi de l'avis"],
  ['langues', "Langues dans lesquelles l'avis en question est officiellement disponible"],
  ['date_publication', "Date d'envoi du pr[ée]sent avis [àa] la publication"],
];

const LABEL_RES = LABELS.map(([key, src]) => [key, new RegExp(`^(?:${src})\\s*:\\s*(.*)$`, 'i')] as const);

/** Champs de la section « Organisations » : les autres libellés de la section 8 concernent l'avis lui-même. */
const ORG_KEYS = new Set(['nom_officiel', 'taille', 'num_enregistrement', 'adresse_postale', 'ville', 'code_postal', 'nuts', 'email', 'telephone', 'roles', 'laureat_lots']);

interface Token {
  key: string;
  value: string;
  section: number;
  org: number;
}

interface Org {
  name: string | null;
  size: string | null;
  registration: string | null;
  address: string | null;
  city: string | null;
  postalCode: string | null;
  nuts: string | null;
  email: string | null;
  phone: string | null;
  roles: string;
  lauLots: string | null;
}

function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  let cur: Token | null = null;
  let section = 0;
  let org = -1;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || /^\d+\/\d+$/.test(line)) continue;
    const sec = line.match(/^Section\s+(\d+)\b/i);
    if (sec) { section = Number(sec[1]); cur = null; continue; }
    const orgHead = line.match(/^8\.1\s+(ORG-\d+)/i);
    if (orgHead) { org += 1; cur = null; continue; }
    if (/^\d+(\.\d+)+\s/.test(line)) { cur = null; continue; }
    const normalized = line.replace(/[’‘`]/g, "'");
    let matched = false;
    for (const [key, re] of LABEL_RES) {
      const m = normalized.match(re);
      if (!m) continue;
      const value = line.slice(normalized.length - m[1].length);
      cur = { key, value, section, org };
      tokens.push(cur);
      matched = true;
      break;
    }
    if (!matched && cur) cur.value = `${cur.value} ${line}`;
  }
  for (const t of tokens) t.value = t.value.replace(/\s+/g, ' ').trim();
  return tokens;
}

function emptyOrg(): Org {
  return { name: null, size: null, registration: null, address: null, city: null, postalCode: null, nuts: null, email: null, phone: null, roles: '', lauLots: null };
}

function emptyWinner(): AwardWinner {
  return { name: '', offerId: null, lot: null, chosenDate: null, size: null, registration: null, address: null, city: null, postalCode: null, nuts: null, email: null, phone: null };
}

function frDateToIso(value: string): string | null {
  const m = value.match(/(\d{2})\/(\d{2})\/(\d{4})/);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
}

function nutsOf(value: string): string | null {
  return value.match(/\(\s*([A-Z]{2}[A-Z0-9]{1,3})\s*\)/)?.[1] ?? null;
}

function intOf(value: string): number | null {
  const m = value.match(/\d+/);
  return m ? Number(m[0]) : null;
}

export function parseAwardNoticeText(text: string): ParsedAwardNotice {
  const tokens = tokenize(text);
  const out: ParsedAwardNotice = {
    idweb: null, noticeType: null, noticeDate: null, procedureId: null, internalId: null, procedureType: null,
    title: null, cpv: null, nuts: null, placeCity: null, placePostalCode: null,
    buyer: { name: null, legalForm: null, activity: null, city: null, postalCode: null, department: null, registration: null },
    criteria: [], winners: [], offersReceived: null, smeOffers: null, groupText: null, groupMembers: [], warnings: [],
  };

  out.idweb = text.match(/Annonce\s+n°\s*(\d{2}-\d+)/i)?.[1] ?? text.match(/idweb:%?(?:22)?"?(\d{2}-\d+)/i)?.[1] ?? null;

  const orgs: Org[] = [];
  let winner: AwardWinner | null = null;
  let criterion: AwardCriterion | null = null;
  let lastSubmissionType = '';

  for (const t of tokens) {
    const v = t.value;
    if (t.section === 8 && t.org >= 0 && ORG_KEYS.has(t.key)) {
      const o = (orgs[t.org] = orgs[t.org] || emptyOrg());
      if (t.key === 'nom_officiel') o.name = v;
      else if (t.key === 'taille') o.size = v || null;
      else if (t.key === 'num_enregistrement') o.registration = v || null;
      else if (t.key === 'adresse_postale') o.address = v || null;
      else if (t.key === 'ville') o.city = v || null;
      else if (t.key === 'code_postal') o.postalCode = v || null;
      else if (t.key === 'nuts') o.nuts = nutsOf(v);
      else if (t.key === 'email') o.email = v || null;
      else if (t.key === 'telephone') o.phone = v || null;
      else if (t.key === 'roles') o.roles = v;
      else if (t.key === 'laureat_lots') o.lauLots = v || null;
      continue;
    }
    switch (t.key) {
      case 'dept_pub': out.buyer.department = v.match(/\d{2,3}|2[AB]/i)?.[0] ?? null; break;
      case 'forme_juridique': out.buyer.legalForm = v || null; break;
      case 'activite': out.buyer.activity = v || null; break;
      case 'titre': if (t.section === 2 && !out.title) out.title = v || null; break;
      case 'id_procedure': out.procedureId = out.procedureId || v || null; break;
      case 'id_interne': if (t.section === 2) out.internalId = v || null; break;
      case 'type_procedure': out.procedureType = v || null; break;
      case 'cpv': out.cpv = out.cpv || v.match(/\d{8}/)?.[0] || null; break;
      case 'nuts': if (t.section !== 8) out.nuts = out.nuts || nutsOf(v); break;
      case 'ville': if (t.section === 5) out.placeCity = out.placeCity || v || null; break;
      case 'code_postal': if (t.section === 5) out.placePostalCode = out.placePostalCode || v || null; break;
      case 'infos_compl':
        if (!out.groupText && /groupement|membres/i.test(v)) out.groupText = v;
        break;
      case 'critere': criterion = { label: '', type: null, weight: null }; out.criteria.push(criterion); break;
      case 'type': if (t.section === 5 && criterion) criterion.type = v || null; break;
      case 'description': if (t.section === 5 && criterion && !criterion.label) criterion.label = v; break;
      case 'poids': if (criterion) criterion.weight = intOf(v); break;
      case 'laureat': winner = emptyWinner(); out.winners.push(winner); break;
      case 'nom_officiel':
        if (t.section === 1) out.buyer.name = v || null;
        else if (t.section === 6 && winner) winner.name = v;
        break;
      case 'id_offre': if (winner) winner.offerId = v || null; break;
      case 'id_lot': if (winner) winner.lot = v || null; break;
      case 'date_choix': if (winner) winner.chosenDate = frDateToIso(v); break;
      case 'type_soumissions': lastSubmissionType = v; break;
      case 'nombre_offres': {
        const n = intOf(v);
        if (/micro|petite|moyenne|pme/i.test(lastSubmissionType)) out.smeOffers = out.smeOffers ?? n;
        else out.offersReceived = out.offersReceived ?? n;
        break;
      }
      case 'type_avis': out.noticeType = v || null; break;
      case 'date_envoi_avis': out.noticeDate = out.noticeDate || frDateToIso(v); break;
      case 'date_publication': out.noticeDate = out.noticeDate || frDateToIso(v); break;
      default: break;
    }
  }

  // Coordonnées de l'acheteur et des lauréats, prises dans la section Organisations.
  const buyerOrg = orgs.find(o => o && /acheteur/i.test(o.roles));
  if (buyerOrg) {
    out.buyer.city = buyerOrg.city;
    out.buyer.postalCode = buyerOrg.postalCode;
    out.buyer.registration = buyerOrg.registration;
    out.buyer.name = out.buyer.name || buyerOrg.name;
  }
  for (const w of out.winners) {
    const key = normalizeCompanyName(w.name);
    const candidates = orgs.filter(o => o && o.name && normalizeCompanyName(o.name) === key && /soumissionnaire|laur/i.test(`${o.roles} ${o.lauLots ?? ''}`));
    const org = candidates.find(o => o.lauLots) || candidates[0];
    if (!org) continue;
    w.size = org.size; w.registration = org.registration; w.address = org.address; w.city = org.city;
    w.postalCode = org.postalCode; w.nuts = org.nuts; w.email = org.email; w.phone = org.phone;
  }

  out.criteria = out.criteria.filter(c => c.label);
  out.groupMembers = parseGroupMembers(out.groupText);

  if (!out.idweb) out.warnings.push("Aucun numéro d'annonce reconnu : le texte ne ressemble pas à un avis du BOAMP.");
  if (!out.winners.length) out.warnings.push('Aucun lauréat reconnu dans cet avis.');
  const total = out.criteria.reduce((sum, c) => sum + (c.weight ?? 0), 0);
  if (out.criteria.length && total !== 100) out.warnings.push(`La somme des pondérations lues (${total}) n'est pas 100 : à vérifier.`);
  if (out.winners.length && out.groupText && !out.groupMembers.length) out.warnings.push('Le groupement lauréat est décrit mais n\'a pas pu être découpé : à saisir à la main.');
  return out;
}
