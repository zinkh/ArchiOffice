import { deadlineParts } from '../src/lib/tenderDeadline';

/** Fenêtre des échéances rappelées, en jours. */
export const DASHBOARD_WINDOW_DAYS = 30;
/** En deçà, une échéance est signalée comme proche. */
export const DASHBOARD_URGENT_DAYS = 7;

export type DeadlineKind = 'submission' | 'withdrawal' | 'visit' | 'milestone';

export interface DashboardTender {
  id: string;
  title: string;
  client?: string | null;
  status: string;
  archived?: boolean;
  submission_deadline?: string | null;
  withdrawal_deadline?: string | null;
  mandatory_visit?: boolean;
  visit_date?: string | null;
  bid_assessment?: { decision: string } | null;
  specialties_list?: { specialty_name: string; contact_id?: string | null }[];
}
export interface DashboardMilestone { id: string; tender_id?: string | null; title: string; due_date?: string | null; completed: boolean }
export interface DashboardSolicitation { tender_id: string; status: string }

export interface UpcomingDeadline<T> {
  key: string; tender: T; kind: DeadlineKind; label?: string; date: string; time: string; daysLeft: number;
}

const DAY_MS = 86_400_000;
const dayNumber = (day: string) => Date.parse(`${day}T00:00:00Z`) / DAY_MS;

/** Jours calendaires entre aujourd'hui (heure locale) et une date : négatif si elle est passée. */
function daysUntil(day: string, now: Date) {
  return dayNumber(day) - dayNumber(deadlineParts(now.toISOString()).date);
}

/** Une date sans heure court jusqu'à la fin du jour ; avec une heure, elle est dépassée dès cette heure. */
function isPast(date: string, time: string, now: Date) {
  const today = deadlineParts(now.toISOString());
  if (date !== today.date) return date < today.date;
  return !!time && time <= today.time;
}

/**
 * Rappels de l'onglet « Tableau de bord » des appels d'offres.
 * Un dossier archivé, ou que le cabinet a décidé de ne pas présenter, n'y figure jamais.
 */
export function buildTenderDashboard<T extends DashboardTender>(
  tenders: T[], milestones: DashboardMilestone[], solicitations: DashboardSolicitation[], now: Date = new Date(),
) {
  const active = tenders.filter(t => !t.archived && t.bid_assessment?.decision !== 'pass');
  const drafts = active.filter(t => t.status === 'Draft');
  const isExpired = (t: T) => {
    const { date, time } = deadlineParts(t.submission_deadline);
    return !!date && isPast(date, time, now);
  };

  const candidates: { tender: T; kind: DeadlineKind; key: string; label?: string; value?: string | null }[] = [
    ...drafts.flatMap(tender => [
      { tender, kind: 'submission' as const, key: `${tender.id}:submission`, value: tender.submission_deadline },
      { tender, kind: 'withdrawal' as const, key: `${tender.id}:withdrawal`, value: tender.withdrawal_deadline },
      { tender, kind: 'visit' as const, key: `${tender.id}:visit`, value: tender.mandatory_visit ? tender.visit_date : null },
    ]),
    // Un jalon compte aussi après le dépôt (audition, négociation), plus une fois le résultat connu.
    ...milestones.filter(m => !m.completed).flatMap(m => {
      const tender = active.find(t => t.id === m.tender_id && (t.status === 'Draft' || t.status === 'Submitted'));
      return tender ? [{ tender, kind: 'milestone' as const, key: m.id, label: m.title, value: m.due_date }] : [];
    }),
  ];
  const upcoming: UpcomingDeadline<T>[] = candidates.flatMap(({ value, ...rest }) => {
    const { date, time } = deadlineParts(value);
    if (!date || isPast(date, time, now)) return [];
    const daysLeft = daysUntil(date, now);
    return daysLeft <= DASHBOARD_WINDOW_DAYS ? [{ ...rest, date, time, daysLeft }] : [];
  }).sort((a, b) => `${a.date}T${a.time || '24:00'}`.localeCompare(`${b.date}T${b.time || '24:00'}`));

  const expired = drafts.filter(isExpired)
    .map(tender => ({ tender, daysLate: Math.abs(daysUntil(deadlineParts(tender.submission_deadline).date, now)) }))
    .sort((a, b) => a.daysLate - b.daysLate);

  const solicited = new Set(solicitations.filter(s => s.status !== 'a_solliciter').map(s => s.tender_id));
  return {
    upcoming,
    expired,
    withoutDeadline: drafts.filter(t => !deadlineParts(t.submission_deadline).date),
    // Un cotraitant déjà nommé en face d'une spécialité vaut sollicitation : l'équipe est engagée.
    withoutSolicitation: drafts.filter(t => !isExpired(t) && !solicited.has(t.id) && !t.specialties_list?.some(s => s.contact_id)),
  };
}
