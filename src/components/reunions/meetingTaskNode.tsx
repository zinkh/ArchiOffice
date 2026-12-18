// Bloc « tâche » des notes de réunion : un nœud Tiptap atomique qui porte l'id d'une vraie tâche du projet
// (table `tasks`, onglet Tâches) et une copie de ce qu'il faut pour l'afficher et l'exporter
// (src/lib/meetingNotesDoc.ts). Les actions (cocher, modifier, supprimer) passent par le contexte que
// fournit MeetingNotesEditor : le nœud ne parle jamais lui-même au serveur.
import { createContext, useContext } from 'react';
import { Node, mergeAttributes } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from '@tiptap/react';
import { useTranslation } from 'react-i18next';
import { IconBuilding, IconCalendar, IconEdit, IconTrash, IconUser, IconUsersGroup } from '@tabler/icons-react';
import type { Task } from '../../types';
import { MEETING_TASK_NODE, formatDueDate, type MeetingTaskAttrs } from '../../lib/meetingNotesDoc';

export interface MeetingTaskActions {
  /** Tâches de la réunion telles que le serveur les connaît (statut modifié depuis le Kanban...). */
  tasksById: Map<string, Task>;
  disabled: boolean;
  toggle: (attrs: MeetingTaskAttrs, update: (patch: Partial<MeetingTaskAttrs>) => void) => void;
  edit: (attrs: MeetingTaskAttrs, update: (patch: Partial<MeetingTaskAttrs>) => void) => void;
  remove: (attrs: MeetingTaskAttrs, deleteNode: () => void) => void;
}

export const MeetingTaskContext = createContext<MeetingTaskActions | null>(null);

const today = () => new Date().toISOString().slice(0, 10);

/** Ce que le bloc affiche : la tâche connue du serveur l'emporte sur la copie du document. */
export function liveTaskAttrs(attrs: MeetingTaskAttrs, task: Task | undefined): MeetingTaskAttrs {
  if (!task) return attrs;
  return {
    ...attrs,
    title: task.title || attrs.title,
    dueDate: task.due_date || null,
    done: task.status === 'done',
    assigneeKind: task.assignee_kind ?? attrs.assigneeKind,
    assigneeId: (task.assignee_kind === 'membre' ? task.assignee_id : task.assignee_contact_id) ?? attrs.assigneeId,
    assigneeLabel: task.assignee_label || attrs.assigneeLabel,
  };
}

function MeetingTaskView({ node, updateAttributes, deleteNode }: ReactNodeViewProps) {
  const { t } = useTranslation();
  const ctx = useContext(MeetingTaskContext);
  const stored = node.attrs as MeetingTaskAttrs;
  const attrs = liveTaskAttrs(stored, ctx?.tasksById.get(stored.taskId));
  const update = (patch: Partial<MeetingTaskAttrs>) => updateAttributes(patch);
  const disabled = !ctx || ctx.disabled;
  const overdue = !attrs.done && !!attrs.dueDate && attrs.dueDate < today();
  const KindIcon = attrs.assigneeKind === 'entreprise' ? IconBuilding : attrs.assigneeKind === 'cotraitant' ? IconUsersGroup : IconUser;

  return (
    <NodeViewWrapper
      as="div"
      data-type="meeting-task"
      contentEditable={false}
      className="meeting-task-block my-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 rounded border px-3 py-2"
      style={{ borderColor: 'var(--tblr-border)', background: 'var(--tblr-surface-2)' }}
    >
      <input
        type="checkbox"
        checked={attrs.done}
        disabled={disabled}
        onChange={() => ctx?.toggle(attrs, update)}
        aria-label={t(attrs.done ? 'mtask_reopen' : 'mtask_mark_done', { title: attrs.title }) as string}
        className="h-4 w-4 cursor-pointer accent-[var(--tblr-primary)] pointer-coarse:h-5 pointer-coarse:w-5"
      />
      <span className="text-[0.6875rem] font-semibold uppercase tracking-wider" style={{ color: 'var(--tblr-muted)' }}>{t('mtask_badge')}</span>
      <span
        className="min-w-0 flex-1 text-sm font-medium"
        style={{ color: 'var(--tblr-text)', textDecoration: attrs.done ? 'line-through' : undefined, opacity: attrs.done ? 0.7 : 1 }}
      >
        {attrs.title}
      </span>
      <span className="inline-flex items-center gap-1 text-xs" style={{ color: attrs.assigneeLabel ? 'var(--tblr-text)' : 'var(--tblr-muted)' }}>
        <KindIcon size={14} aria-hidden />
        {attrs.assigneeLabel || t('mtask_unassigned')}
      </span>
      {attrs.dueDate && (
        <span className="inline-flex items-center gap-1 text-xs" style={{ color: overdue ? 'var(--tblr-danger)' : 'var(--tblr-muted)' }}>
          <IconCalendar size={14} aria-hidden />
          {formatDueDate(attrs.dueDate)}
        </span>
      )}
      {!disabled && (
        <span className="inline-flex items-center gap-1">
          <button
            type="button"
            onClick={() => ctx?.edit(attrs, update)}
            aria-label={t('mtask_edit', { title: attrs.title }) as string}
            className="btn btn-ghost min-h-7 min-w-7 px-1 pointer-coarse:min-h-11 pointer-coarse:min-w-11"
          >
            <IconEdit size={15} aria-hidden />
          </button>
          <button
            type="button"
            onClick={() => ctx?.remove(attrs, deleteNode)}
            aria-label={t('mtask_delete', { title: attrs.title }) as string}
            className="btn btn-ghost min-h-7 min-w-7 px-1 pointer-coarse:min-h-11 pointer-coarse:min-w-11"
          >
            <IconTrash size={15} aria-hidden />
          </button>
        </span>
      )}
    </NodeViewWrapper>
  );
}

export const MeetingTaskNode = Node.create({
  name: MEETING_TASK_NODE,
  group: 'block',
  atom: true,
  draggable: true,
  selectable: true,

  addAttributes() {
    return {
      taskId: { default: null },
      title: { default: '' },
      assigneeKind: { default: null },
      assigneeId: { default: null },
      assigneeLabel: { default: '' },
      dueDate: { default: null },
      done: { default: false },
    };
  },
  parseHTML() {
    return [{ tag: 'div[data-type="meeting-task"]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes({ 'data-type': 'meeting-task' }, HTMLAttributes)];
  },
  addNodeView() {
    return ReactNodeViewRenderer(MeetingTaskView);
  },
});
