// Statistiques de la veille concurrentielle : calcul pur sur les lignes déjà lues
// (avis, lauréats, membres de groupement), sans accès à la base. Seul le LAURÉAT
// est nommé dans un avis : ce sont des statistiques de marchés remportés, jamais
// un taux de réussite d'un concurrent. `coverage` dit sur quelle part des avis
// le groupement a pu être lu, pour ne pas surévaluer un classement.

export interface StatRow {
  key: string;
  label: string;
  count: number;
}

export interface StatLink {
  buyer: string;
  winner: string;
  count: number;
}

export interface AwardStats {
  totals: {
    notices: number;
    withGroup: number;
    averageOffers: number | null;
    smeShare: number | null;
    averageTechnicalWeight: number | null;
  };
  coverage: number | null;
  byYear: StatRow[];
  topWinners: StatRow[];
  topBuyers: StatRow[];
  byCategory: StatRow[];
  byDepartment: StatRow[];
  byCity: StatRow[];
  betByRole: Record<string, StatRow[]>;
  links: StatLink[];
}

interface NoticeRow { category?: string; id: string; notice_date?: string | null; buyer_name?: string | null; buyer_normalized?: string | null; department?: string | null; place_city?: string | null; buyer_city?: string | null; offers_received?: number | null; sme_offers?: number | null; criteria?: Array<{ label?: string; weight?: number | null }> | null }
interface WinnerRow { notice_id: string; name: string; name_normalized: string }
interface MemberRow { notice_id: string; name: string; name_normalized: string; role: string }

export interface AwardStatsInput {
  notices: NoticeRow[];
  winners: WinnerRow[];
  members: MemberRow[];
}

const SPECIALIST_ROLES = ['bet', 'structure', 'fluides', 'acoustique', 'economie', 'paysage'] as const;

/** Compte par clé et garde le libellé le plus fréquent de chaque clé. */
class Counter {
  private counts = new Map<string, number>();
  private labels = new Map<string, Map<string, number>>();

  add(key: string | null | undefined, label?: string | null, by = 1) {
    if (!key) return;
    this.counts.set(key, (this.counts.get(key) ?? 0) + by);
    const text = (label || key).trim();
    const seen = this.labels.get(key) ?? new Map<string, number>();
    seen.set(text, (seen.get(text) ?? 0) + by);
    this.labels.set(key, seen);
  }

  rows(top: number): StatRow[] {
    return [...this.counts.entries()]
      .map(([key, count]) => ({ key, count, label: [...(this.labels.get(key) ?? [])].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'fr'))[0]?.[0] ?? key }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'fr'))
      .slice(0, top);
  }
}

function cityKey(city: string | null | undefined): string | null {
  const k = (city || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  return k || null;
}

function average(values: number[]): number | null {
  return values.length ? Math.round((values.reduce((s, v) => s + v, 0) / values.length) * 10) / 10 : null;
}

export function computeAwardStats(input: AwardStatsInput, opts: { top?: number; allWinners?: boolean } = {}): AwardStats {
  const top = opts.top ?? 20;
  const noticeIds = new Set(input.notices.map(n => n.id));
  const winners = input.winners.filter(w => noticeIds.has(w.notice_id));
  const members = input.members.filter(m => noticeIds.has(m.notice_id));
  const noticeById = new Map(input.notices.map(n => [n.id, n]));

  const byCategory = new Counter();
  const byYear = new Counter();
  const topBuyers = new Counter();
  const byDepartment = new Counter();
  const byCity = new Counter();
  const offers: number[] = [];
  const technical: number[] = [];
  let smeNumerator = 0;
  let smeDenominator = 0;

  for (const n of input.notices) {
    byYear.add(n.notice_date ? String(n.notice_date).slice(0, 4) : null);
    topBuyers.add(n.buyer_normalized, n.buyer_name);
    byCategory.add(n.category);
    byDepartment.add(n.department);
    byCity.add(cityKey(n.place_city || n.buyer_city), n.place_city || n.buyer_city);
    if (typeof n.offers_received === 'number') {
      offers.push(n.offers_received);
      if (typeof n.sme_offers === 'number') { smeNumerator += n.sme_offers; smeDenominator += n.offers_received; }
    }
    const weight = (n.criteria || []).find(c => /technique/i.test(c.label || '') && typeof c.weight === 'number')?.weight;
    if (typeof weight === 'number') technical.push(weight);
  }

  const topWinners = new Counter();
  const links = new Map<string, StatLink>();
  const seenWins = new Set<string>();
  for (const w of winners) {
    const win = JSON.stringify([w.notice_id, w.name_normalized]);
    if (seenWins.has(win)) continue;
    seenWins.add(win);
    topWinners.add(w.name_normalized, w.name);
    const notice = noticeById.get(w.notice_id);
    if (!notice?.buyer_normalized) continue;
    const key = `${notice.buyer_normalized}|${w.name_normalized}`;
    const link = links.get(key) ?? { buyer: notice.buyer_name || notice.buyer_normalized, winner: w.name, count: 0 };
    link.count += 1;
    links.set(key, link);
  }

  // Un bureau d'études compte une fois par avis, même s'il figure deux fois dans le texte.
  const betByRole: Record<string, StatRow[]> = {};
  for (const role of SPECIALIST_ROLES) {
    const counter = new Counter();
    const seen = new Set<string>();
    for (const m of members) {
      if (m.role !== role) continue;
      const once = `${m.notice_id}|${m.name_normalized}`;
      if (seen.has(once)) continue;
      seen.add(once);
      counter.add(m.name_normalized, m.name);
    }
    betByRole[role] = counter.rows(top);
  }

  const withGroup = new Set(members.map(m => m.notice_id)).size;
  return {
    totals: {
      notices: input.notices.length,
      withGroup,
      averageOffers: average(offers),
      smeShare: smeDenominator ? Math.round((smeNumerator / smeDenominator) * 1000) / 10 : null,
      averageTechnicalWeight: average(technical),
    },
    coverage: input.notices.length ? Math.round((withGroup / input.notices.length) * 1000) / 10 : null,
    byYear: byYear.rows(50).sort((a, b) => a.key.localeCompare(b.key)),
    topWinners: topWinners.rows(opts.allWinners ? Infinity : top),
    topBuyers: topBuyers.rows(top),
    byCategory: byCategory.rows(Infinity),
    byDepartment: byDepartment.rows(top),
    byCity: byCity.rows(top),
    betByRole,
    links: [...links.values()].sort((a, b) => b.count - a.count || a.buyer.localeCompare(b.buyer, 'fr')).slice(0, 50),
  };
}
