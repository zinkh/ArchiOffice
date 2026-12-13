// Libellés lisibles des missions d'agents : intitulé, statut, journal, priorité.
// Logique pure, sans React, testée dans src/lib/__tests__/agentMissionLabels.test.ts.

export interface MissionTask {
  title: string; description: string; priority: string; due_date: string | null; evidence: string;
  assignee_id?: string | null; assignee_name?: string | null;
}

/** Dossier rattaché par l'agent : une affaire, une proposition ou un appel d'offres. */
export type DossierType = 'project' | 'proposal' | 'tender';
export interface MissionDossier { type: DossierType; id: string; label: string }
export const DOSSIER_KIND: Record<DossierType, string> = { project: 'Affaire', proposal: 'Proposition', tender: "Appel d'offres" };

/** Action que l'agent propose d'exécuter après validation. */
export interface MissionAction {
  kind: 'reply_email' | 'task';
  to: string | null; subject: string | null; body: string | null;
  documents: Array<{ id: string; name: string }>;
}
export interface MissionPlan {
  dossier?: MissionDossier | null;
  action?: MissionAction | null;
  execution?: { sent_at: string; from: string | null } | null;
}

export interface MissionSummary {
  id: string;
  status: string;
  instruction: string;
  source_type: string;
  coordinator_agent_id: string;
  delegate_agent_id: string | null;
  project_id?: string | null;
  project_label?: string | null;
  dossier?: MissionDossier | null;
  action_kind?: MissionAction['kind'] | null;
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
export function missionContext(m: Pick<MissionSummary, 'task_proposal' | 'source_subject' | 'source_sender' | 'project_label' | 'source_type' | 'dossier'>): string {
  const parts: string[] = [];
  if (m.source_sender) parts.push(m.source_sender);
  else parts.push(sourceLabel(m.source_type));
  if (m.task_proposal?.title && m.source_subject) parts.push(m.source_subject);
  parts.push(dossierLabel(m));
  return parts.join(' · ');
}

/** Dossier lisible : « Proposition PR-12 Extension » ; l'affaire seule n'a pas de préfixe. */
export function dossierLabel(m: Pick<MissionSummary, 'project_label' | 'dossier'>): string {
  if (m.dossier && m.dossier.type !== 'project') return DOSSIER_KIND[m.dossier.type] + ' ' + m.dossier.label;
  return m.project_label || m.dossier?.label || 'Sans affaire';
}

const PRIORITY_LABEL: Record<string, string> = { low: 'Basse', normal: 'Normale', high: 'Haute', urgent: 'Urgente' };
export function priorityLabel(priority: string): string {
  return PRIORITY_LABEL[priority] || priority;
}

const EVENT_LABEL: Record<string, string> = {
  created: 'Mission ouverte', review: 'Proposition prête', handoff: 'Transmise au spécialiste',
  specialist: 'Avis du spécialiste', retry: 'Nouvelle tentative', failed: 'Échec',
  cancelled: 'Annulée', completed: 'Terminée sans action', approved: 'Tâche créée',
  edited: 'Corrigée', executed: 'Action exécutée',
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

/**
 * Texte d'agent sans balisage Markdown : titres « ### », gras « ** », puces « - »
 * deviennent du texte lisible (les puces restent, en « • »).
 */
export function plainAgentText(text: string): string {
  return String(text || '')
    .split('\n')
    .map(line => line
      .replace(/^\s{0,3}#{1,6}\s+/, '')
      .replace(/^(\s*)[-*+]\s+/, '$1• ')
      .replace(/\*\*(.+?)\*\*/g, '$1')
      .replace(/__(.+?)__/g, '$1')
      .replace(/(^|[\s(])\*([^*\s][^*]*?)\*(?=[\s).,;:!?]|$)/g, '$1$2')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/^\s*(-{3,}|\*{3,})\s*$/, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Voisins d'une mission dans la liste affichée, pour les flèches gauche et droite. */
export function missionNeighbours(ids: string[], currentId: string | null | undefined) {
  const index = currentId ? ids.indexOf(currentId) : -1;
  return {
    index,
    prev: index > 0 ? ids[index - 1] : null,
    next: index >= 0 && index < ids.length - 1 ? ids[index + 1] : null,
  };
}

/** Mission à ouvrir une fois celle-ci traitée : la suivante, sinon la précédente, sinon aucune. */
export function missionAfterHandling(ids: string[], currentId: string): string | null {
  const { index, prev, next } = missionNeighbours(ids, currentId);
  if (index < 0) return ids[0] || null;
  return next || prev;
}
