// Lieu à montrer sur la carte d'une annonce de la veille : le lieu d'exécution quand l'annonce en
// donne un vrai, sinon l'adresse du maître d'ouvrage lue dans le texte. Rien n'est deviné : sans code
// postal ni commune, pas d'adresse. Les flux perdent parfois leurs accents (« d'ex�cution »), d'où
// les « . » à la place des lettres accentuées dans les motifs. Pur et testé.
import { usableSiteAddress } from './tenderSiteAddress';

export interface NoticeLocation {
  kind: 'execution' | 'buyer';
  /** Nom du maître d'ouvrage, quand l'annonce le donne à côté de l'adresse. */
  name: string | null;
  /** Adresse affichée. */
  address: string;
  /** Texte envoyé au géocodeur (sans code CEDEX, que les bases d'adresses ne connaissent pas). */
  query: string;
}

export interface NoticeFields {
  ville_execution?: string | null;
  description?: string | null;
}

interface PostalAddress { street: string | null; postcode: string; city: string; cedex: boolean }

const MAX_BLOCK_LINES = 10;
const MAX_NAME_CHARS = 120;

const STREET_WORDS = 'rue|avenue|av|boulevard|bd|chemin|place|route|all.es?|impasse|quai|cours|passage|square|esplanade|parvis|faubourg|zone|za|zac|zi|z\\.\\s?a\\.?|z\\.\\s?i\\.?';
const STARTS_WITH_STREET = new RegExp(`^(${STREET_WORDS})(?![\\wÀ-ÿ])`, 'i');
const STREET_SEGMENT = new RegExp(`^(?:\\d{1,4}(?:\\s?[/-]\\s?\\d{1,4})?\\s*(?:bis|ter|quater)?\\s*,?\\s+)?(?:${STREET_WORDS})(?![\\wÀ-ÿ]).*$`, 'i');

// Départements et régions donnés seuls : trop vagues, et un géocodeur y verrait une rue ou un hameau.
const VAGUE_PLACES = new Set((
  'ain,aisne,allier,alpes de haute provence,hautes alpes,alpes maritimes,ardeche,ardennes,ariege,aube,aude,aveyron,'
  + 'bouches du rhone,calvados,cantal,charente,charente maritime,cher,correze,corse du sud,haute corse,cote d or,'
  + 'cotes d armor,creuse,dordogne,doubs,drome,eure,eure et loir,finistere,gard,haute garonne,gers,gironde,herault,'
  + 'ille et vilaine,indre,indre et loire,isere,jura,landes,loir et cher,loire,haute loire,loire atlantique,loiret,lot,'
  + 'lot et garonne,lozere,maine et loire,manche,marne,haute marne,mayenne,meurthe et moselle,meuse,morbihan,moselle,'
  + 'nievre,nord,oise,orne,pas de calais,puy de dome,pyrenees atlantiques,hautes pyrenees,pyrenees orientales,bas rhin,'
  + 'haut rhin,rhone,haute saone,saone et loire,sarthe,savoie,haute savoie,seine maritime,seine et marne,yvelines,'
  + 'deux sevres,somme,tarn,tarn et garonne,var,vaucluse,vendee,vienne,haute vienne,vosges,yonne,territoire de belfort,'
  + 'essonne,hauts de seine,seine saint denis,val de marne,val d oise,'
  + 'alsace,lorraine,champagne ardenne,grand est,ile de france,hauts de france,normandie,bretagne,pays de la loire,'
  + 'centre val de loire,bourgogne franche comte,nouvelle aquitaine,occitanie,auvergne rhone alpes,'
  + 'provence alpes cote d azur,corse,france,fra'
).split(','));

function normalize(text: string): string {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

/** « Bas-Rhin », « Meurthe-et-Moselle, Marne », « 51 Marne », « Moselle (57) » : aucun lieu précis. */
function isVaguePlace(place: string): boolean {
  if (/^(?:divers|plusieurs|diff.rent|multi|voir|cf\b|selon)|\bd.partement\b/i.test(place)) return true;
  if (STARTS_WITH_STREET.test(place.replace(/^\d+\s*/, ''))) return false;
  const parts = place.split(/[,;/]/)
    .map(part => normalize(part).replace(/^(\d{1,3}|2[ab])\s+|\s+(\d{1,3}|2[ab])$/g, ''))
    .filter(Boolean);
  return parts.length === 0 || parts.every(part => VAGUE_PLACES.has(part) || /^\d+$/.test(part));
}

function precisePlace(raw: string | null | undefined): string | null {
  const place = usableSiteAddress(raw);
  return place && !isVaguePlace(place) ? place : null;
}

/** Lieu d'exécution écrit dans le texte sous un libellé que la relève n'a pas reconnu. */
function executionPlaceInText(text: string): string | null {
  for (const match of text.matchAll(/lieux? (?:principal )?d.ex.cution([^:\n]{0,30}):[ \t]*([^\n]+)/gi)) {
    const value = match[2].trim();
    // Codes NUTS (TED) ou valeur coupée par le flux : inutilisable.
    if (/nuts/i.test(match[1]) || /(\.{3}|…)$/.test(value)) continue;
    const place = precisePlace(value);
    if (place) return place;
  }
  return null;
}

function cleanCity(raw: string): { city: string; cedex: boolean } {
  const cedex = /\bcedex\b/i.test(raw);
  const city = raw
    .replace(/[\s-]*\bcedex\b.*$/i, '')
    .replace(/\s*[-–]?\s*\b(t.l(.phone)?|fax|e-?mail|m.l|courriel|france|FR)(?![\wÀ-ÿ]).*$/i, '')
    .replace(/\s+[-–].*$/, '')
    .replace(/[\s'’-]+$/, '')
    .trim();
  return { city, cedex };
}

/** « 52120 CHÂTEAUVILLAIN » dans une ligne, avec ce qui le précède. */
function readPostcodeCity(line: string): { before: string; postcode: string; city: string; cedex: boolean } | null {
  const match = line.match(/^(.*?)(?<![\w.-])(\d{5})\s*[-–]?\s+([A-Za-zÀ-ÿ\uFFFD][A-Za-zÀ-ÿ\uFFFD'’ –-]*)/);
  if (!match) return null;
  const { city, cedex } = cleanCity(match[3]);
  return city.length < 2 ? null : { before: match[1], postcode: match[2], city, cedex };
}

const POST_BOX = /[\s,-]*(?:BP|CS|TSA)\s*n?°?\s*\d[\d ]*\.?/g;

function streetIn(line: string): string | null {
  const segments = line.replace(POST_BOX, '').replace(/^[^:,\d]{0,40}:\s*/, '').split(/,(?!\s*(?:bis|ter)\b)|\s[-–]\s/).map(s => s.trim());
  // « 10, rue X » : le numéro isolé appartient au segment suivant.
  const joined = segments.reduce<string[]>((acc, segment) => {
    const last = acc[acc.length - 1];
    return last !== undefined && /^\d{1,4}(\s?(bis|ter))?$/i.test(last)
      ? [...acc.slice(0, -1), `${last} ${segment}`]
      : [...acc, segment];
  }, []);
  const street = joined.reverse().find(segment => STREET_SEGMENT.test(segment));
  return street ? street.replace(/[\s.,-]+$/, '') : null;
}

/** Première adresse postale d'un bloc de lignes : rue la plus proche au-dessus du code postal. */
function readAddress(lines: string[]): PostalAddress | null {
  for (let i = 0; i < lines.length; i++) {
    const found = readPostcodeCity(lines[i].replace(POST_BOX, ' '));
    if (!found) continue;
    const candidates = [found.before, ...lines.slice(0, i).reverse()];
    const street = candidates.map(streetIn).find(Boolean) ?? null;
    return { street, postcode: found.postcode, city: found.city, cedex: found.cedex };
  }
  return null;
}

function toLocation(name: string | null, address: PostalAddress): NoticeLocation {
  const { street, postcode, city, cedex } = address;
  const cleanName = name?.replace(/\s+/g, ' ').replace(/[\s.,:;-]+$/, '').trim().slice(0, MAX_NAME_CHARS);
  const join = (cityPart: string) => [street, cityPart].filter(Boolean).join(', ');
  return {
    kind: 'buyer',
    name: cleanName || null,
    address: join(`${postcode} ${city}${cedex ? ' CEDEX' : ''}`),
    query: join(cedex ? city : `${postcode} ${city}`),
  };
}

/** Annonces en « clé:valeur » de Marchés Online (« code postal du moa balisé:88400 »). */
function buyerFromTags(text: string): NoticeLocation | null {
  const tag = (label: string) => text.match(new RegExp(`^${label}[^:\\n]*:[ \\t]*(.+)$`, 'im'))?.[1].trim() ?? '';
  const postcode = tag('code postal du moa');
  const { city, cedex } = cleanCity(tag('ville du moa'));
  if (!/^\d{5}$/.test(postcode) || city.length < 2) return null;
  const street = tag('ligne d.adresse du moa').replace(POST_BOX, '').trim() || null;
  return toLocation(tag('raison sociale du moa'), { street, postcode, city, cedex });
}

/** « Alsace Habitat (67100 - Strasbourg) », seul sur sa ligne. */
function buyerFromParentheses(lines: string[]): NoticeLocation | null {
  for (const line of lines) {
    const match = line.match(/^(?:-\s*)?(?:(?:organisme|acheteur)\s*:\s*)?([^:()]{2,120}?)\s*\((\d{5})\s*-\s*([^()]+)\)$/i);
    if (!match) continue;
    const { city, cedex } = cleanCity(match[3]);
    if (city) return toLocation(match[1], { street: null, postcode: match[2], city, cedex });
  }
  return null;
}

const BUYER_HEADER = /^(?:section\s+)?[\d.\s–-]*(?:nom(?:,| et) adresse[^:]*|.{0,40}\bidenti(?:t.|fication) de (?:l.organisme|la collectivit.)[^:]*|collectivit. lan.ant[^:]*|(?:pouvoir|entit.) adjudicat[^\s:]*|ma.tre (?:de l.|d.)ouvrage|(?:organisme )?acheteur(?: public)?|personne publique|.?tablissement)\s*(?::\s*(.*))?$/i;
// Une autre partie ou une autre rubrique commence : l'adresse qui suit n'est plus celle de l'acheteur.
const OTHER_SECTION = /^(?:section\s+)?[\d.\s–-]*(?:objet|ma.trise d|ma.tre d..?.{1,2}uvre|mandataire|architecte|proc.dure|description|titre|lieu|adresse d|lots?\b|dur.e|crit.re|instance|tribunal|renseignements|date)/i;
const CONTACT_LINE = /^(?:t.l|fax|m.l|e-?mail|courriel|site|https?:|www\.|correspondant|repr.sentant|contact|adresse|forme juridique|activit.)/i;

const NOTICE_TITLE = /^(?:avis\b|publication$|march. |\*{5,})/i;

function buyerBlock(lines: string[]): string[] {
  const end = lines.findIndex(line => OTHER_SECTION.test(line));
  return lines.slice(0, end === -1 ? MAX_BLOCK_LINES : Math.min(end, MAX_BLOCK_LINES));
}

function nameIn(block: string[]): string | null {
  for (const line of block) {
    if (CONTACT_LINE.test(line) || NOTICE_TITLE.test(line)) continue;
    const text = line.replace(/^nom(?: officiel)?\s*:\s*/i, '');
    // « Ville, 1 rue X, 54000 Nancy » : le nom est ce qui précède l'adresse.
    const name = streetIn(text) || readPostcodeCity(text) ? text.split(/,|\s[-–]\s?/)[0] : text;
    if (/[A-Za-zÀ-ÿ]{2}/.test(name) && !streetIn(name) && !readPostcodeCity(name)) return name;
  }
  return null;
}

/** Bloc qui suit « Nom et adresse de la personne publique », « Acheteur », « Maître d'ouvrage »... */
function buyerFromHeader(lines: string[]): NoticeLocation | null {
  for (let i = 0; i < lines.length; i++) {
    const header = lines[i].match(BUYER_HEADER);
    if (!header) continue;
    const block = buyerBlock([header[1] ?? '', ...lines.slice(i + 1, i + 1 + MAX_BLOCK_LINES)].filter(Boolean));
    const address = readAddress(block);
    if (address) return toLocation(nameIn(block), address);
  }
  return null;
}

// Intitulé de l'opération : une adresse qui s'y trouve est celle du chantier, pas de l'acheteur.
const OPERATION_LINE = /\b(?:mission|travaux|r.habilitation|r.novation|construction|restructuration|ma.trise d)/i;

/** En-tête postal sans libellé, en tête d'annonce ou après un filet : rue puis ligne « code postal ville » exigées. */
function buyerFromLetterhead(lines: string[]): NoticeLocation | null {
  const starts = [0, ...lines.flatMap((line, i) => (/^\*{5,}/.test(line) ? [i + 1] : []))];
  for (const start of starts) {
    const block = buyerBlock(lines.slice(start).filter(l => !/^(?:dce livr|web\.\d)/i.test(l)));
    const operation = block.findIndex(line => OPERATION_LINE.test(line));
    const head = operation === -1 ? block : block.slice(0, operation);
    const cityLine = head.findIndex(line => /^\d{5}\s/.test(line) && readPostcodeCity(line));
    const address = cityLine === -1 ? null : readAddress(head.slice(0, cityLine + 1));
    if (address?.street) return toLocation(nameIn(head), address);
  }
  return null;
}

export function noticeLocation(notice: NoticeFields): NoticeLocation | null {
  const text = (notice.description ?? '').replace(/<[^>\n]*>/g, ' ').replace(/\r/g, '');
  const place = precisePlace(notice.ville_execution) ?? executionPlaceInText(text);
  if (place) return { kind: 'execution', name: null, address: place, query: place };

  const lines = text.split('\n').map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  return buyerFromTags(text) ?? buyerFromHeader(lines) ?? buyerFromParentheses(lines) ?? buyerFromLetterhead(lines);
}
