// Création et modification d'une tâche décidée en réunion : intitulé, à qui elle est confiée (équipe du
// projet, entreprise titulaire d'un lot ou cotraitant, listes de GET /api/meetings/:id/task-assignees),
// échéance et priorité. L'écriture (POST/PUT /api/tasks) est faite par MeetingNotesEditor.
import { useState } from 'react';
import { AnimatePresence } from 'motion/react';
import { useTranslation } from 'react-i18next';
import { ModalShell } from '../ui/ModalShell';
import { TASK_PRIORITIES, type TaskPriority } from '../../schemas/task.schema';
import type { MeetingTaskAssigneeKind } from '../../lib/meetingNotesDoc';

export interface AssigneeOption { id: string; label: string; detail: string }

export interface MeetingTaskAssigneeLists {
  membres: AssigneeOption[];
  entreprises: AssigneeOption[];
  cotraitants: AssigneeOption[];
}

export interface MeetingTaskDraft {
  title: string;
  assigneeKind: MeetingTaskAssigneeKind | null;
  assigneeId: string | null;
  assigneeLabel: string;
  dueDate: string | null;
  priority: TaskPriority;
}

interface MeetingTaskDialogProps {
  open: boolean;
  mode: 'create' | 'edit';
  initial: MeetingTaskDraft;
  assignees: MeetingTaskAssigneeLists | null;
  assigneesError: string | null;
  onClose: () => void;
  onSubmit: (draft: MeetingTaskDraft) => Promise<void>;
}

const GROUPS: { kind: MeetingTaskAssigneeKind; labelKey: string; list: keyof MeetingTaskAssigneeLists }[] = [
  { kind: 'membre', labelKey: 'mtask_group_membres', list: 'membres' },
  { kind: 'entreprise', labelKey: 'mtask_group_entreprises', list: 'entreprises' },
  { kind: 'cotraitant', labelKey: 'mtask_group_cotraitants', list: 'cotraitants' },
];

const encode = (kind: MeetingTaskAssigneeKind | null, id: string | null) => (kind && id ? `${kind}:${id}` : '');

function MeetingTaskForm({ mode, initial, assignees, assigneesError, onClose, onSubmit }: Omit<MeetingTaskDialogProps, 'open'>) {
  const { t } = useTranslation();
  const [title, setTitle] = useState(initial.title);
  const [assignee, setAssignee] = useState(encode(initial.assigneeKind, initial.assigneeId));
  const [dueDate, setDueDate] = useState(initial.dueDate ?? '');
  const [priority, setPriority] = useState<TaskPriority>(initial.priority);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Attribution enregistrée qui n'est plus dans les listes (lot réattribué) : on la garde affichée.
  const known = GROUPS.some(g => assignees?.[g.list].some(o => encode(g.kind, o.id) === assignee));
  const keepCurrent = !!assignee && !known && assignee === encode(initial.assigneeKind, initial.assigneeId);
  const dirty = title !== initial.title || assignee !== encode(initial.assigneeKind, initial.assigneeId)
    || dueDate !== (initial.dueDate ?? '') || priority !== initial.priority;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!title.trim()) { setError(t('mtask_title_required') as string); return; }
    const [kind, ...rest] = assignee ? assignee.split(':') : [];
    const id = rest.join(':') || null;
    const group = GROUPS.find(g => g.kind === kind);
    const option = group ? assignees?.[group.list].find(o => o.id === id) : undefined;
    setSaving(true);
    setError(null);
    try {
      await onSubmit({
        title: title.trim(),
        assigneeKind: (group?.kind ?? null),
        assigneeId: id,
        assigneeLabel: option?.label ?? (keepCurrent ? initial.assigneeLabel : ''),
        dueDate: dueDate || null,
        priority,
      });
    } catch (e: unknown) {
      setError(e instanceof Error && e.message ? e.message : (t('mtask_save_error') as string));
      setSaving(false);
    }
  };

  return (
    <ModalShell
      title={t(mode === 'create' ? 'mtask_new_title' : 'mtask_edit_title')}
      subtitle={t('mtask_dialog_subtitle')}
      onClose={onClose}
      busy={saving}
      dirty={dirty}
      size="md"
      footer={
        <div className="flex justify-end gap-2">
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={saving}>{t('mtask_cancel')}</button>
          <button type="submit" form="meeting-task-form" className="btn btn-primary" disabled={saving}>
            {saving ? t('mtask_saving') : t(mode === 'create' ? 'mtask_create' : 'mtask_save')}
          </button>
        </div>
      }
    >
      <form id="meeting-task-form" onSubmit={submit} className="space-y-4">
        <label className="block">
          <span className="block text-sm font-medium mb-1" style={{ color: 'var(--tblr-text)' }}>{t('mtask_field_title')}</span>
          <input
            autoFocus
            className="tblr-input w-full"
            value={title}
            maxLength={200}
            onChange={e => setTitle(e.target.value)}
            placeholder={t('mtask_title_placeholder') as string}
          />
        </label>
        <label className="block">
          <span className="block text-sm font-medium mb-1" style={{ color: 'var(--tblr-text)' }}>{t('mtask_field_assignee')}</span>
          <select className="tblr-input w-full" value={assignee} onChange={e => setAssignee(e.target.value)}>
            <option value="">{t('mtask_unassigned')}</option>
            {keepCurrent && <option value={assignee}>{initial.assigneeLabel}</option>}
            {GROUPS.map(g => {
              const list = assignees?.[g.list] ?? [];
              if (!list.length) return null;
              return (
                <optgroup key={g.kind} label={t(g.labelKey) as string}>
                  {list.map(o => (
                    <option key={o.id} value={encode(g.kind, o.id)}>{o.detail ? `${o.label} (${o.detail})` : o.label}</option>
                  ))}
                </optgroup>
              );
            })}
          </select>
          {!assignees && !assigneesError && <span className="block mt-1 text-xs" style={{ color: 'var(--tblr-muted)' }}>{t('mtask_assignees_loading')}</span>}
          {assigneesError && <span role="alert" className="block mt-1 text-xs" style={{ color: 'var(--tblr-danger)' }}>{assigneesError}</span>}
          {assignees && !assignees.entreprises.length && !assignees.cotraitants.length && (
            <span className="block mt-1 text-xs" style={{ color: 'var(--tblr-muted)' }}>{t('mtask_no_companies')}</span>
          )}
        </label>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="block">
            <span className="block text-sm font-medium mb-1" style={{ color: 'var(--tblr-text)' }}>{t('mtask_field_due')}</span>
            <input type="date" className="tblr-input w-full" value={dueDate} onChange={e => setDueDate(e.target.value)} />
          </label>
          <label className="block">
            <span className="block text-sm font-medium mb-1" style={{ color: 'var(--tblr-text)' }}>{t('mtask_field_priority')}</span>
            <select className="tblr-input w-full" value={priority} onChange={e => setPriority(e.target.value as TaskPriority)}>
              {TASK_PRIORITIES.map(p => <option key={p} value={p}>{t(`task_priority_${p}`)}</option>)}
            </select>
          </label>
        </div>
        {error && <p role="alert" className="text-sm" style={{ color: 'var(--tblr-danger)' }}>{error}</p>}
      </form>
    </ModalShell>
  );
}

export function MeetingTaskDialog(props: MeetingTaskDialogProps) {
  const { open, ...rest } = props;
  return <AnimatePresence>{open && <MeetingTaskForm key="meeting-task" {...rest} />}</AnimatePresence>;
}
