export const reasons = ['price', 'technical', 'references', 'team', 'other'] as const;
export const fields = ['hours', 'rate', 'expenses', 'fees'] as const;
export type Costs = Record<typeof fields[number], number | null> & { reason: typeof reasons[number] | null };

export function validCosts(value: unknown): value is Costs {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const row = value as Costs;
  return Object.keys(row).length === 5 && (row.reason === null || reasons.includes(row.reason))
    && fields.every(key => {
      const n = row[key];
      return n === null || (typeof n === 'number' && n >= 0 && n <= (key === 'hours' || key === 'rate' ? 100000 : 1e9)
        && Number(n.toFixed(2)) === n);
    });
}

// Arrondir par dossier, puis additionner en centimes.
export function cost(row?: Costs | null) {
  if (!row || row.hours == null || row.rate == null || row.expenses == null) return null;
  return Math.round(Math.round(row.hours * 100) * Math.round(row.rate * 100) / 100) + Math.round(row.expenses * 100);
}

export function balance(rows: { status: string; bid_costs?: Costs | null }[]) {
  let total = 0, known = 0, spend = 0, fees = 0, missingFees = 0;
  const losses = new Map<Costs['reason'], number>();
  for (const { status, bid_costs: data } of rows) {
    if (status !== 'Won' && status !== 'Lost') continue;
    total++;
    const amount = cost(data);
    if (amount !== null) {
      known++;
      spend += amount;
    }
    if (status === 'Won') {
      if (data?.fees == null) missingFees++;
      else fees += Math.round(data.fees * 100);
    } else {
      const key = data?.reason ?? null;
      losses.set(key, (losses.get(key) ?? 0) + 1);
    }
  }
  const ratio = known === total && !missingFees && fees > 0 ? spend / fees : null;
  return { total, known, spend, fees, missingFees, ratio, losses };
}
