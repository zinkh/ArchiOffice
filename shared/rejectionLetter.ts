// Lecture d'un courrier de non-retenue (« Notification d'offre non retenue »,
// articles R2181-1 et suivants du code de la commande publique). Calcul pur et
// déterministe, sans IA : le texte vient d'un PDF (couche texte ou OCR) ou d'un
// copier-coller. Contrairement à un avis de résultats du BOAMP, le courrier
// donne le rang de l'offre, ses notes par critère et celles de l'attributaire.
// Rien n'est inventé : une note illisible reste absente et un avertissement le dit.

export type CriterionKind = 'prix' | 'technique' | 'autre';

export interface LetterScore {
  criterion: string;
  kind: CriterionKind;
  points: number;
  /** Note maximale du critère quand le courrier l'écrit (« 46,5 / 60 »). */
  max: number | null;
}

export interface LetterCandidate {
  /** Nom du candidat ; null pour l'offre du destinataire, désignée par « votre offre ». */
  name: string | null;
  members: string[];
  isSelf: boolean;
  isWinner: boolean;
  rank: number | null;
  scores: LetterScore[];
  total: number | null;
}

export interface ParsedRejectionLetter {
  kind: 'rejection_letter';
  buyer: string | null;
  operation: string | null;
  subject: string | null;
  /** Date du courrier, AAAA-MM-JJ. */
  letterDate: string | null;
  /** Date à partir de laquelle le marché peut être signé (fin du délai de suspension), AAAA-MM-JJ. */
  signableFrom: string | null;
  standstillDays: number | null;
  rank: number | null;
  offersCount: number | null;
  criteria: Array<{ label: string; kind: CriterionKind; max: number | null }>;
  candidates: LetterCandidate[];
  warnings: string[];
}

const MONTHS = ['janvier', 'fevrier', 'mars', 'avril', 'mai', 'juin', 'juillet', 'aout', 'septembre', 'octobre', 'novembre', 'decembre'];
const NUM = String.raw`(\d{1,3}(?:[.,]\d{1,3})?)`;

function stripAccents(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

/** Nombre français (« 46,5 ») ou anglais (« 27.1 »). */
export function frenchNumber(raw: string): number {
  return Number(raw.replace(/\s/g, '').replace(',', '.'));
}

/** Corrige les erreurs d'OCR les plus fréquentes sur ces courriers, sans toucher au sens. */
function cleanOcr(text: string): string {
  return text
    .replace(/\r/g, '')
    .replace(/[’`´]/g, "'")
    .replace(/(\d)\s*(?:¢|€|c|é|e|è)\s*me\b/gi, '$1ème')
    .replace(/(\d)\s*(?:er|ère|ere|eme|ème|e|ᵉ|°)\b/gi, (m, d) => `${d}ème`)
    .replace(/[ \t]+/g, ' ');
}

/** Le texte ressemble-t-il à un courrier de non-retenue plutôt qu'à un avis publié ? */
export function isRejectionLetter(text: string): boolean {
  const s = stripAccents(cleanOcr(text)).toLowerCase();
  const rejected = /offre non retenue|candidature non retenue|n'a pas ete retenue?|n'avons pas retenu|rejet de (?:votre|l') ?(?:offre|candidature)|offre (?:a ete )?(?:rejetee|ecartee)/.test(s);
  const scored = /points?\b|note (?:globale|finale|totale)|position sur|classee?/.test(s);
  return rejected && scored;
}

export function criterionKind(label: string): CriterionKind {
  const s = stripAccents(label).toLowerCase();
  if (/prix|financ|cout|honorair|montant|tarif|remuneration|economique/.test(s)) return 'prix';
  if (/techni|qualit|methodo|memoire|competen|moyens|valeur|references|organisation|architect|environnement/.test(s)) return 'technique';
  return 'autre';
}

function isoDate(day: string, month: string, year: string): string | null {
  const d = Number(day);
  const m = /^\d+$/.test(month) ? Number(month) : MONTHS.indexOf(stripAccents(month).toLowerCase()) + 1;
  const y = Number(year.length === 2 ? `20${year}` : year);
  if (!(d >= 1 && d <= 31 && m >= 1 && m <= 12 && y >= 2000 && y <= 2100)) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function findDate(text: string, re: RegExp): string | null {
  const m = text.match(re);
  if (!m) return null;
  return isoDate(m[1], m[2], m[3]);
}
const DATE = String.raw`(\d{1,2})(?:er)?\s+([a-zéèûô]+|\d{1,2})\s+(\d{4})`;
const DATE_NUM = String.raw`(\d{1,2})[/.](\d{1,2})[/.](\d{2,4})`;

function cleanLabel(raw: string): string {
  return raw.replace(/[«»"]/g, '').replace(/\s+/g, ' ').replace(/[\s.:;,]+$/, '').trim();
}

/** Lignes de notes d'une section : « 46,5 points pour le critère valeur technique », « Prix : 24 / 40 ». */
function scoresOf(section: string): { scores: LetterScore[]; total: number | null } {
  const scores: LetterScore[] = [];
  let total: number | null = null;
  for (const raw of section.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const tot = stripAccents(line).match(new RegExp(String.raw`\bn\w{0,3}e\s+(?:globale|finale|totale|ponderee)\s*(?:de|:|=)?\s*${NUM}`, 'i'))
      ?? stripAccents(line).match(new RegExp(String.raw`^total\s*(?:de|:|=)?\s*${NUM}`, 'i'));
    if (tot) { if (total === null) total = frenchNumber(tot[1]); continue; }
    const a = line.match(new RegExp(String.raw`^${NUM}\s*(?:/\s*${NUM}\s*)?(?:points?|pts?)?\s*(?:/\s*${NUM}\s*)?(?:pour|au titre d[ue]|sur)\s+(?:le|la|l')?\s*(?:sous-)?crit[èe]re\s*(?:n°\s*\d+\s*)?(?:[:«-]\s*)?(.+)$`, 'i'));
    if (a) {
      const max = a[2] ?? a[3];
      scores.push({ criterion: cleanLabel(a[4]), kind: criterionKind(a[4]), points: frenchNumber(a[1]), max: max ? frenchNumber(max) : null });
      continue;
    }
    const b = line.match(new RegExp(String.raw`^(?:crit[èe]re\s*(?:n°\s*\d+\s*)?[:-]?\s*)?([A-Za-zÀ-ÿ'][A-Za-zÀ-ÿ' ()-]{2,70}?)\s*[:=-]\s*${NUM}\s*(?:points?|pts?)?\s*(?:/\s*${NUM})?\s*(?:points?|pts?)?$`, 'i'));
    if (b && !/^(note|total|rang|classement)/i.test(stripAccents(b[1]))) {
      scores.push({ criterion: cleanLabel(b[1]), kind: criterionKind(b[1]), points: frenchNumber(b[2]), max: b[3] ? frenchNumber(b[3]) : null });
    }
  }
  return { scores, total };
}

const SELF_START = /votre (?:proposition|offre|candidature)[^\n]{0,40}?(?:a|ont) obtenu|vous avez obtenu|notes? (?:attribuees? a|de) votre (?:offre|proposition)/i;
const WINNER_START = /(?:attributaire|titulaire|laureat|retenue? est|offre retenue)/i;

/** Nom de l'attributaire, et membres du groupement séparés par « / ». */
function winnerName(section: string): { name: string | null; members: string[] } {
  const flat = section.replace(/\n(?!\s*(?:qui|ayant|avec|pour)\b)/g, ' ');
  const m = flat.match(/(?:attributaire|titulaire|laur[ée]at)[^.]*?\b(?:est|sont)\s*:?\s*(?:le\s+groupement\s+(?:conjoint\s+|solidaire\s+)?|la\s+soci[ée]t[ée]\s+|l'entreprise\s+|le\s+cabinet\s+|le\s+candidat\s+|l'agence\s+)?(.+?)(?=\s+(?:qui|ayant|avec|pour un montant|dont)\b|[.,;:\n]|$)/i)
    ?? flat.match(/offre retenue est celle d[ue]\s+(?:groupement\s+)?(.+?)(?=\s+(?:qui|ayant|avec)\b|[.,;:\n]|$)/i);
  if (!m) return { name: null, members: [] };
  const name = m[1].replace(/\s+/g, ' ').trim();
  if (name.length < 2 || name.length > 200) return { name: null, members: [] };
  const members = name.split(/\s+\/\s+|\s*\/\s*(?=[A-Z])/).map(s => s.trim()).filter(Boolean);
  return { name, members: members.length > 1 ? members : [] };
}

function sum(scores: LetterScore[]): number {
  return Math.round(scores.reduce((acc, s) => acc + s.points, 0) * 100) / 100;
}

export function parseRejectionLetter(input: string): ParsedRejectionLetter {
  const text = cleanOcr(input);
  const plain = stripAccents(text);
  const warnings: string[] = [];

  const operation = text.match(/Op[ée]ration\s*:\s*([^\n]+)/i)?.[1]?.trim() ?? null;
  const subject = text.match(/Objet(?:\s+de\s+la\s+consultation|\s+du\s+march[ée])?\s*:\s*([^\n]+)/i)?.[1]?.trim() ?? null;
  const buyerSig = text.match(/^\s*Pour\s+(?:la|le|l')\s*([A-Z][A-Za-zÀ-ÿ0-9'&. -]{1,60}?)\s*$/m)?.[1]?.trim();
  const buyer = buyerSig ?? null;

  const letterDate = findDate(text, new RegExp(String.raw`\ble\s+${DATE}`, 'i')) ?? findDate(text, new RegExp(String.raw`\ble\s+${DATE_NUM}`, 'i'));
  const signableFrom = findDate(text, new RegExp(String.raw`(?:sign[ée]\w*|signature)[^\n.]{0,60}?(?:à compter du|a compter du|à partir du|a partir du|apres le|après le)\s+${DATE}`, 'i'))
    ?? findDate(text, new RegExp(String.raw`(?:sign[ée]\w*|signature)[^\n.]{0,60}?(?:à compter du|a compter du|à partir du|a partir du)\s+${DATE_NUM}`, 'i'));
  const standstill = plain.match(/delai de suspension\D{0,20}(\d{1,2})\s*jours/i);

  const rankMatch = plain.match(/(\d{1,2})\s*(?:eme|ere|e)?\s*(?:position|rang|place)\s*(?:sur|\/)\s*(\d{1,2})/i)
    ?? plain.match(/class[ée]e?\s*(?:en\s*)?(\d{1,2})\s*(?:eme|e)?\s*(?:sur|\/)\s*(\d{1,2})/i)
    ?? plain.match(/rang\s*(?:n°\s*)?:?\s*(\d{1,2})\s*(?:sur|\/)\s*(\d{1,2})/i);
  const rank = rankMatch ? Number(rankMatch[1]) : null;
  let offersCount = rankMatch ? Number(rankMatch[2]) : null;
  if (offersCount === null) {
    const received = plain.match(/(\d{1,2})\s*(?:offres|candidatures|plis)\s*(?:ont ete\s*)?(?:recues|deposees|remises)/i);
    if (received) offersCount = Number(received[1]);
  }
  if (rank !== null && offersCount !== null && rank > offersCount) warnings.push(`Rang lu (${rank}) supérieur au nombre d'offres (${offersCount}) : vérifiez le courrier.`);

  // Sections : de « votre proposition a obtenu » à l'attributaire, puis de l'attributaire à la fin des notes.
  const lines = text.split('\n');
  const selfIdx = lines.findIndex(l => SELF_START.test(stripAccents(l)));
  const winnerIdx = lines.findIndex((l, i) => i !== selfIdx && WINNER_START.test(stripAccents(l)) && !/votre/i.test(l));
  const candidates: LetterCandidate[] = [];

  if (selfIdx >= 0) {
    const end = winnerIdx > selfIdx ? winnerIdx : lines.length;
    const { scores, total } = scoresOf(lines.slice(selfIdx + 1, Math.min(end, selfIdx + 15)).join('\n'));
    candidates.push({ name: null, members: [], isSelf: true, isWinner: false, rank, scores, total });
  } else {
    warnings.push('Notes de votre offre non trouvées dans le courrier.');
  }

  if (winnerIdx >= 0) {
    const end = selfIdx > winnerIdx ? selfIdx : lines.length;
    const block = lines.slice(winnerIdx, Math.min(end, winnerIdx + 15)).join('\n');
    const { name, members } = winnerName(block);
    const { scores, total } = scoresOf(lines.slice(winnerIdx + 1, Math.min(end, winnerIdx + 15)).join('\n'));
    candidates.push({ name, members, isSelf: false, isWinner: true, rank: 1, scores, total });
    if (!name) warnings.push("Nom de l'attributaire illisible.");
    if (scores.length === 0) warnings.push("Le courrier ne donne pas les notes de l'attributaire : les honoraires des concurrents ne peuvent pas être estimés.");
  } else {
    warnings.push('Attributaire non trouvé dans le courrier.');
  }

  for (const c of candidates) {
    if (c.total === null && c.scores.length > 0) c.total = sum(c.scores);
    else if (c.total !== null && c.scores.length > 0 && Math.abs(sum(c.scores) - c.total) > 0.11) {
      warnings.push(`${c.isSelf ? 'Votre offre' : c.name || 'Attributaire'} : la somme des notes (${sum(c.scores)}) ne correspond pas à la note globale (${c.total}). Une note a peut-être été mal lue.`);
    }
  }

  const criteria: ParsedRejectionLetter['criteria'] = [];
  for (const c of candidates) {
    for (const s of c.scores) {
      const known = criteria.find(k => stripAccents(k.label).toLowerCase() === stripAccents(s.criterion).toLowerCase());
      if (known) { if (known.max === null && s.max !== null) known.max = s.max; }
      else criteria.push({ label: s.criterion, kind: s.kind, max: s.max });
    }
  }
  if (!criteria.some(c => c.kind === 'prix')) warnings.push('Aucune note de prix lue : les honoraires des concurrents ne peuvent pas être estimés.');

  return {
    kind: 'rejection_letter', buyer, operation, subject, letterDate, signableFrom,
    standstillDays: standstill ? Number(standstill[1]) : null,
    rank, offersCount, criteria, candidates, warnings,
  };
}

/** Valide un courrier renvoyé par le navigateur avant enregistrement : bornes, types, tailles. */
export function sanitizeRejectionLetter(raw: unknown): ParsedRejectionLetter | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, any>;
  const str = (v: unknown, max = 300) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
  const num = (v: unknown, max = 1000) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max ? v : null);
  const date = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
  const kind = (v: unknown): CriterionKind => (v === 'prix' || v === 'technique' ? v : 'autre');
  if (!Array.isArray(r.candidates)) return null;
  const candidates: LetterCandidate[] = r.candidates.slice(0, 20).map((c: any) => ({
    name: str(c?.name, 200),
    members: Array.isArray(c?.members) ? c.members.map((m: unknown) => str(m, 200)).filter(Boolean).slice(0, 15) as string[] : [],
    isSelf: c?.isSelf === true,
    isWinner: c?.isWinner === true,
    rank: num(c?.rank, 99),
    total: num(c?.total),
    scores: Array.isArray(c?.scores) ? c.scores.slice(0, 15).map((s: any) => ({
      criterion: str(s?.criterion, 120) ?? 'Critère', kind: kind(s?.kind), points: num(s?.points) ?? 0, max: num(s?.max),
    })) : [],
  }));
  if (candidates.filter(c => c.isSelf).length > 1) return null;
  return {
    kind: 'rejection_letter',
    buyer: str(r.buyer, 200), operation: str(r.operation), subject: str(r.subject),
    letterDate: date(r.letterDate), signableFrom: date(r.signableFrom), standstillDays: num(r.standstillDays, 90),
    rank: num(r.rank, 99), offersCount: num(r.offersCount, 99),
    criteria: Array.isArray(r.criteria) ? r.criteria.slice(0, 15).map((c: any) => ({ label: str(c?.label, 120) ?? 'Critère', kind: kind(c?.kind), max: num(c?.max) })) : [],
    candidates,
    warnings: Array.isArray(r.warnings) ? r.warnings.map((w: unknown) => str(w, 300)).filter(Boolean).slice(0, 20) as string[] : [],
  };
}
