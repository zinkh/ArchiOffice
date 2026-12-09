// Libellés lisibles des missions d'agents : intitulé, statut, journal, priorité.
// Logique pure, sans React, testée dans src/lib/__tests__/agentMissionLabels.test.ts.

export interface MissionTask { title: string; description: string; priority: string; due_date: string | null; evidence: string }

export interface MissionSummary {
  id: string;
  status: string;
  instruction: string;
  source_type: string;
  coordinator_agent_id: string;
  delegate_agent_id: string | null;
  project_id?: string | null;
  project_label?: string | null;
  source_subject?: string | null;
  source_sender?: string | null;
  created_at: string;
  result_text: string | null;
  task_proposal: MissionTask | null;
  error_message: string | null;
  created_task_id: string | null;
}

export const STATUS_LABEL: Record<string, string> = {
  queued: 'En attente', running: 'Analyse en cours', delegated: 'Chez le spécialiste',
  review: 'À valider', applying: 'Création en cours',
  completed: 'Terminée', failed: 'Échec', cancelled: 'Annulée',
};

/** Ton du statut : seul « à valider » et « échec » attirent l'œil, le reste reste en gris. */
export type StatusTone = 'action' | 'progress' | 'done' | 'error' | 'muted';
export function statusTone(status: string): StatusTone {
  if (status === 'review') return 'action';
  if (status === 'failed') return 'error';
  if (status === 'completed') return 'done';
  if (status === 'cancelled') return 'muted';
  return 'progress';
}

export type MissionFilter = 'review' | 'progress' | 'closed' | 'all';
export const FILTERS: Array<{ key: MissionFilter; label: string }> = [
  { key: 'review', label: 'À valider' },
  { key: 'progress', label: 'En cours' },
  { key: 'closed', label: 'Clôturées' },
  { key: 'all', label: 'Toutes' },
];
export function matchesFilter(status: string, filter: MissionFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'review') return status === 'review';
  if (filter === 'closed') return ['completed', 'cancelled', 'failed'].includes(status);
  return ['queued', 'running', 'delegated', 'applying'].includes(status);
}

const SOURCE_LABEL: Record<string, string> = {
  forwarded_email: 'Mail', manual: 'Saisie manuelle', document: 'Document',
};
export function sourceLabel(sourceType: string): string {
  return SOURCE_LABEL[sourceType] || sourceType;
}

/**
 * Intitulé d'une mission dans la liste. La consigne est la même pour toutes les
 * missions issues des mails : on montre d'abord la tâche proposée, puis l'objet du
 * mail, et la consigne seulement en dernier recours.
 */
export function missionTitle(m: Pick<MissionSummary, 'task_proposal' | 'source_subject' | 'instruction'>): string {
  return m.task_proposal?.title?.trim() || m.source_subject?.trim() || m.instruction;
}

/** Ligne de contexte : expéditeur, objet (si le titre est déjà la tâche) et affaire. */
export function missionContext(m: Pick<MissionSummary, 'task_proposal' | 'source_subject' | 'source_sender' | 'project_label' | 'source_type'>): string {
  const parts: string[] = [];
  if (m.source_sender) parts.push(m.source_sender);
  else parts.push(sourceLabel(m.source_type));
  if (m.task_proposal?.title && m.source_subject) parts.push(m.source_subject);
  parts.push(m.project_label || 'Sans affaire');
  return parts.join(' · ');
}

const PRIORITY_LABEL: Record<string, string> = { low: 'Basse', normal: 'Normale', high: 'Haute', urgent: 'Urgente' };
export function priorityLabel(priority: string): string {
  return PRIORITY_LABEL[priority] || priority;
}

const EVENT_LABEL: Record<string, string> = {
  created: 'Mission ouverte', review: 'Proposition prête', handoff: 'Transmise au spécialiste',
  specialist: 'Avis du spécialiste', retry: 'Nouvelle tentative', failed: 'Échec',
  cancelled: 'Annulée', completed: 'Terminée sans action', approved: 'Tâche créée',
};
export function eventLabel(kind: string): string {
  return EVENT_LABEL[kind] || kind;
}

/** Détail d'un événement : le type de source brut (« forwarded_email ») devient lisible. */
export function eventDetail(kind: string, detail: string): string {
  if (kind === 'created' && SOURCE_LABEL[detail]) return 'Source : ' + SOURCE_LABEL[detail].toLowerCase();
  return detail;
}

/** Date courte : heure seule le jour même, jour et heure sinon, année si elle diffère. */
export function shortDate(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const time = d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === now.toDateString()) return "Aujourd'hui, " + time;
  const sameYear = d.getFullYear() === now.getFullYear();
  const day = d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) });
  return day + ', ' + time;
}
