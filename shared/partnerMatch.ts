import { awardCategory } from './awardCategories';

export const declarations = ['unknown', 'free', 'same_lot', 'other_lot', 'unspecified_lot'] as const;
export type Declaration = typeof declarations[number];
export type Exclusivity = 'totale' | 'partielle' | 'aucune' | 'indeterminee' | null;
export function checkExclusivity(rule: Exclusivity, declaration: Declaration) {
  if (rule === 'aucune') return 'unrestricted';
  if (!rule || rule === 'indeterminee') return 'check_rule';
  if (declaration === 'unknown') return 'check_partner';
  if (declaration === 'free') return 'clear';
  if (rule === 'totale' || declaration === 'same_lot') return 'conflict';
  return declaration === 'other_lot' ? 'distinct' : 'check_lot';
}

function normalize(name?: string | null) {
  return (name || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

export function specialtyKey(name?: string) {
  return normalize(name).replace(/^(bet|bureau d etudes?)\b\s*/, '').replace(/^structures$/, 'structure');
}

// Les numéros de lots distinguent deux sollicitations, mais ne font pas
// partie de la spécialité d'un contact dans l'annuaire.
function discipline(label: string) {
  return specialtyKey(specialtyKey(label)
    .replace(/^lot (?:n |no |numero )?\d+ /, '')
    .replace(/ lot (?:n |no |numero )?\d+$/, ''));
}

type TenderInfo = { id: string; client: string; title: string; project_category?: string | null; status: string };
type Assignment = { tender_id: string; contact_id?: string; specialty_name: string };
export type TrackRecord = { contact: string; specialty: string; total: number; won: number; buyer: number; similar: number };

export function historyFor(target: TenderInfo, tenders: TenderInfo[], assignments: Assignment[]) {
  const prior = new Map(tenders.filter(t => t.id !== target.id && ['Submitted', 'Won', 'Lost'].includes(t.status)).map(t => [t.id, t]));
  const buyer = normalize(target.client);
  const category = target.project_category || awardCategory(target.title);
  const records = new Map<string, TrackRecord>();
  const seen = new Set<string>();
  for (const assignment of assignments) {
    const tender = prior.get(assignment.tender_id);
    const contact = assignment.contact_id;
    const specialty = discipline(assignment.specialty_name);
    if (!tender || !contact || !specialty) continue;
    const key = JSON.stringify([contact, specialty]);
    const once = JSON.stringify([key, tender.id]);
    if (seen.has(once)) continue;
    seen.add(once);
    const row = records.get(key) ?? { contact, specialty, total: 0, won: 0, buyer: 0, similar: 0 };
    row.total++;
    if (tender.status === 'Won') row.won++;
    if (buyer && buyer === normalize(tender.client)) row.buyer++;
    if (category !== 'other' && category === (tender.project_category || awardCategory(tender.title))) row.similar++;
    records.set(key, row);
  }
  return [...records.values()];
}

type Candidate = { id: string; first_name: string; last_name: string; company_name?: string; relation_status?: string | null; specialite?: string[] };
type Member = { contact_id?: string; specialty_name: string };
export function recommend(name: string, contacts: Candidate[], history: TrackRecord[], excluded: Member[]) {
  const key = specialtyKey(name);
  const field = discipline(name);
  if (!field) return [];
  const skip = new Set(excluded.filter(s => specialtyKey(s.specialty_name) === key).map(s => s.contact_id));
  const records = new Map(history.filter(h => h.specialty === field).map(h => [h.contact, h]));
  return contacts.flatMap(contact => {
    if (contact.relation_status === 'inactif' || skip.has(contact.id)) return [];
    const record = records.get(contact.id);
    const listed = contact.specialite?.some(tag => discipline(tag) === field);
    if (!record && !listed) return [];
    const person = [contact.first_name, contact.last_name].filter(Boolean).join(' ');
    const label = [contact.company_name, person].filter(Boolean).join(' · ');
    if (!label) return [];
    return [{ id: contact.id, label, listed, buyer: record?.buyer ?? 0, similar: record?.similar ?? 0,
      won: record?.won ?? 0, total: record?.total ?? 0 }];
  }).sort((a,b) => b.buyer - a.buyer || b.similar - a.similar || b.won - a.won ||
    b.total - a.total || a.label.localeCompare(b.label, 'fr'));
}
