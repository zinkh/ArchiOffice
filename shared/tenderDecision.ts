import { awardCategory } from './awardCategories';

export const weights = {
  references: 25, team: 20, margin: 20, capacity: 15, proximity: 10, buyer: 10,
} as const;
export type Factor = keyof typeof weights;
export const factors = Object.keys(weights) as Factor[];
export type Ratings = Partial<Record<Factor, number>>;
export const decisions = ['pending', 'bid', 'pass'] as const;
export interface Assessment {
  ratings: Ratings;
  decision: typeof decisions[number];
  reason: string;
}

export function parseAssessment(value: unknown): Assessment | null {
  if (!value || typeof value !== 'object' || !('ratings' in value) || !('decision' in value) || !('reason' in value)) return null;
  const { ratings, decision, reason } = value;
  if (!ratings || typeof ratings !== 'object' || Array.isArray(ratings) ||
      typeof reason !== 'string' || reason.length > 1000) return null;
  const choice = decisions.find(d => d === decision);
  if (!choice) return null;
  for (const [k, v] of Object.entries(ratings)) {
    if (!Object.hasOwn(weights, k) || !Number.isInteger(v) || v < 0 || v > 5) return null;
  }
  return { ratings, decision: choice, reason: reason.trim() };
}

function normalize(text?: string | null) {
  return (text || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

type Opportunity = {
  title: string; project_category?: string | null; client: string;
  specialties_list?: { specialty_name: string }[];
  partner_analysis?: { specialties: string[] } | null;
};
type Reference = { name?: string; category?: string; client?: string; project_id?: string; custom_reference_id?: string };
type Reply = { specialty_name: string; status: string };

export function suggestRatings(row: Opportunity, references: Reference[], replies: Reply[]) {
  const ratings: Ratings = {};
  const category = row.project_category || awardCategory(row.title);
  const buyer = normalize(row.client);
  const distinct = new Map(references.map((r, i) => [
    r.project_id ? 'p:' + r.project_id : 'r:' + (r.custom_reference_id || i), r,
  ]));
  const refs = [...distinct.values()];
  const similar = refs.filter(ref => category !== 'other' &&
    (ref.category === category || awardCategory([ref.category, ref.name].join(' ')) === category)).length;
  if (similar) ratings.references = Math.min(5, Math.round(5 * similar / 3));
  const known = refs.filter(ref => buyer && normalize(ref.client) === buyer).length;
  if (known) ratings.buyer = 5;
  const required = new Set((row.partner_analysis?.specialties.length
    ? row.partner_analysis.specialties : (row.specialties_list || []).map(s => s.specialty_name)).map(normalize).filter(Boolean));
  const confirmed = new Set(replies.filter(r => r.status === 'accepte').map(r => normalize(r.specialty_name)));
  const covered = [...required].filter(s => confirmed.has(s)).length;
  if (required.size && replies.some(r => (r.status === 'accepte' || r.status === 'decline') && required.has(normalize(r.specialty_name)))) {
    ratings.team = Math.round(5 * covered / required.size);
  }
  return { ratings, similar, known, covered, required: required.size };
}

export function evaluate(auto: Ratings, manual: Ratings) {
  let min = 0;
  let unknown = 0;
  const missing: Factor[] = [];
  for (const key of factors) {
    const rating = manual[key] ?? auto[key];
    if (rating == null) {
      missing.push(key);
      unknown += weights[key];
    } else min += weights[key] * rating / 5;
  }
  const recommendation = missing.length ? 'incomplete'
    : min >= 75 ? 'recommended' : min >= 50 ? 'review' : 'low';
  return { min, max: min + unknown, missing, recommendation };
}
