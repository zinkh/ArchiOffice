// Proposition de composition de groupement à partir de l'historique des avis de résultats.
// Calcul pur et déterministe : aucune IA, chaque rang s'explique par des comptages
// (marchés remportés au total, chez le maître d'ouvrage visé, dans le département,
// dans les 24 derniers mois). Seuls les lauréats sont connus : un candidat est un
// bureau d'études qui a figuré dans un groupement retenu, jamais un taux de réussite.

import { normalizeCompanyName } from './awardNoticeParser';

export const SPECIALIST_ROLES = ['bet', 'structure', 'fluides', 'acoustique', 'economie', 'paysage'] as const;
export type SpecialistRole = typeof SPECIALIST_ROLES[number];

/** Une spécialité est proposée si elle figure dans au moins ce quart des groupements lus. */
const SUGGESTED_PRESENCE = 0.25;
const RECENT_MONTHS = 24;
const PAIR_MIN_COUNT = 2;
const WEIGHT_BUYER = 3;
const WEIGHT_DEPARTMENT = 2;

interface NoticeRow { id: string; notice_date?: string | null; buyer_normalized?: string | null; department?: string | null }
interface MemberRow { notice_id: string; name: string; name_normalized: string; role: string }

export interface ProposalOptions {
  /** Maître d'ouvrage visé, en clé normalisée (`buyer_normalized`). */
  buyer?: string;
  department?: string;
  now?: Date;
  /** Candidats gardés par spécialité (3 par défaut). */
  top?: number;
}

export interface GroupCandidate {
  key: string;
  name: string;
  total: number;
  atBuyer: number;
  inDepartment: number;
  recent: number;
  score: number;
  contact: { id: string; name: string } | null;
}

export interface RoleProposal {
  role: SpecialistRole;
  /** Part des groupements lus où cette spécialité figure (0 à 1). */
  presence: number;
  suggested: boolean;
  candidates: GroupCandidate[];
}

export interface GroupProposal {
  basis: { notices: number; noticesWithGroup: number; matchingBuyer: number; matchingDepartment: number };
  roles: RoleProposal[];
  /** Binômes de bureaux d'études retenus ensemble au moins deux fois. */
  pairs: Array<{ a: string; b: string; count: number }>;
}

export function proposeGroup(input: { notices: NoticeRow[]; members: MemberRow[] }, opts: ProposalOptions = {}): GroupProposal {
  const top = opts.top ?? 3;
  const now = opts.now ?? new Date();
  const recentLimit = new Date(now);
  recentLimit.setMonth(recentLimit.getMonth() - RECENT_MONTHS);
  const recentIso = recentLimit.toISOString().slice(0, 10);

  const noticeById = new Map(input.notices.map(n => [n.id, n]));
  const members = input.members.filter(m => noticeById.has(m.notice_id));
  const noticesWithGroup = new Set(members.map(m => m.notice_id)).size;

  type Acc = { notices: Set<string>; names: Map<string, number> };
  const byRole = new Map<SpecialistRole, Map<string, Acc>>();
  const noticesOfRole = new Map<SpecialistRole, Set<string>>();
  const keysOfNotice = new Map<string, Set<string>>();

  for (const m of members) {
    const role = m.role as SpecialistRole;
    if (!SPECIALIST_ROLES.includes(role)) continue;
    const perRole = byRole.get(role) ?? new Map<string, Acc>();
    const acc = perRole.get(m.name_normalized) ?? { notices: new Set<string>(), names: new Map<string, number>() };
    acc.notices.add(m.notice_id);
    acc.names.set(m.name, (acc.names.get(m.name) ?? 0) + 1);
    perRole.set(m.name_normalized, acc);
    byRole.set(role, perRole);
    const present = noticesOfRole.get(role) ?? new Set<string>();
    present.add(m.notice_id);
    noticesOfRole.set(role, present);
    const keys = keysOfNotice.get(m.notice_id) ?? new Set<string>();
    keys.add(m.name_normalized);
    keysOfNotice.set(m.notice_id, keys);
  }

  const bestName = (acc: Acc) => [...acc.names.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'fr'))[0][0];

  const roles: RoleProposal[] = SPECIALIST_ROLES.map(role => {
    const candidates: GroupCandidate[] = [...(byRole.get(role)?.entries() ?? [])].map(([key, acc]) => {
      let atBuyer = 0, inDepartment = 0, recent = 0;
      for (const id of acc.notices) {
        const n = noticeById.get(id)!;
        if (opts.buyer && n.buyer_normalized === opts.buyer) atBuyer += 1;
        if (opts.department && n.department === opts.department) inDepartment += 1;
        if (n.notice_date && String(n.notice_date).slice(0, 10) >= recentIso) recent += 1;
      }
      const total = acc.notices.size;
      return { key, name: bestName(acc), total, atBuyer, inDepartment, recent, score: total + WEIGHT_BUYER * atBuyer + WEIGHT_DEPARTMENT * inDepartment + recent, contact: null };
    }).sort((a, b) => b.score - a.score || b.total - a.total || a.name.localeCompare(b.name, 'fr')).slice(0, top);
    const presence = noticesWithGroup ? (noticesOfRole.get(role)?.size ?? 0) / noticesWithGroup : 0;
    return { role, presence, suggested: presence >= SUGGESTED_PRESENCE, candidates };
  });

  // Binômes : deux bureaux d'études distincts figurant dans un même groupement retenu.
  const labels = new Map<string, string>();
  for (const perRole of byRole.values()) for (const [key, acc] of perRole) if (!labels.has(key)) labels.set(key, bestName(acc));
  const pairCounts = new Map<string, number>();
  for (const keys of keysOfNotice.values()) {
    const list = [...keys].filter(k => labels.has(k)).sort();
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const id = `${list[i]}|${list[j]}`;
      pairCounts.set(id, (pairCounts.get(id) ?? 0) + 1);
    }
  }
  const pairs = [...pairCounts.entries()]
    .filter(([, count]) => count >= PAIR_MIN_COUNT)
    .map(([id, count]) => { const [a, b] = id.split('|'); return { a: labels.get(a)!, b: labels.get(b)!, count }; })
    .sort((x, y) => y.count - x.count || x.a.localeCompare(y.a, 'fr'))
    .slice(0, 10);

  return {
    basis: {
      notices: input.notices.length,
      noticesWithGroup,
      matchingBuyer: opts.buyer ? input.notices.filter(n => n.buyer_normalized === opts.buyer).length : 0,
      matchingDepartment: opts.department ? input.notices.filter(n => n.department === opts.department).length : 0,
    },
    roles,
    pairs,
  };
}

interface ContactRow { id: string; company_name?: string | null; first_name?: string | null; last_name?: string | null }

/** Rattache chaque candidat à un contact du cabinet de même entreprise (forme juridique ignorée). */
export function attachContacts(proposal: GroupProposal, contacts: ContactRow[]): GroupProposal {
  const byCompany = new Map<string, ContactRow>();
  for (const c of contacts) {
    const key = c.company_name ? normalizeCompanyName(c.company_name) : '';
    if (key && !byCompany.has(key)) byCompany.set(key, c);
  }
  return {
    ...proposal,
    roles: proposal.roles.map(r => ({
      ...r,
      candidates: r.candidates.map(c => {
        const hit = byCompany.get(c.key);
        return { ...c, contact: hit ? { id: hit.id, name: [hit.first_name, hit.last_name].filter(Boolean).join(' ') || hit.company_name || '' } : null };
      }),
    })),
  };
}
