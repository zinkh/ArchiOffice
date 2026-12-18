// Notes de réunion en blocs : l'éditeur de la Base de données (BlockEditor) avec, en plus, le bloc « Tâche ».
// Une tâche des notes est une vraie tâche du projet (onglet Tâches, Kanban, calendrier), confiée à un membre
// de l'équipe, à une entreprise titulaire d'un lot ou à un cotraitant. Les notes elles-mêmes (document et
// texte brut) sont enregistrées par la page Réunions ; ce composant n'écrit que les tâches.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Editor } from '@tiptap/react';
import type { JSONContent } from '@tiptap/core';
import { useTranslation } from 'react-i18next';
import { IconListCheck, IconPlus } from '@tabler/icons-react';
import { BlockEditor, type ExtraSlashBlock } from '../kb/BlockEditor';
import { useConfirmDialog } from '../ui/ConfirmDialog';
import { apiFetch } from '../../lib/api';
import type { KbBlock } from '../../lib/kbBlocks';
import { MEETING_TASK_NODE, type MeetingTaskAttrs } from '../../lib/meetingNotesDoc';
import type { Task } from '../../types';
import { MeetingTaskContext, MeetingTaskNode, liveTaskAttrs, type MeetingTaskActions } from './meetingTaskNode';
import { MeetingTaskDialog, type MeetingTaskAssigneeLists, type MeetingTaskDraft } from './MeetingTaskDialog';

/** Pas d'image ni de fichier dans les notes : les photos de la réunion ont leur propre section. */
const MEETING_BLOCKS: readonly KbBlock[] = ['text', 'h1', 'h2', 'h3', 'bullet', 'ordered', 'todo', 'toggle', 'quote', 'divider', 'table'];
const EXTENSIONS = [MeetingTaskNode];

interface MeetingNotesEditorProps {
  meetingId: string;
  projectId: string | null;
  /** Réunion créée hors ligne, pas encore sur le serveur : une tâche ne peut pas encore y être rattachée. */
  pendingSync?: boolean;
  online: boolean;
  value: JSONContent;
  onChange: (doc: JSONContent) => void;
  onBlur?: () => void;
}

interface DialogState {
  mode: 'create' | 'edit';
  initial: MeetingTaskDraft;
  submit: (draft: MeetingTaskDraft) => Promise<void>;
}

const today = () => new Date().toISOString().slice(0, 10);

const EMPTY_DRAFT: MeetingTaskDraft = { title: '', assigneeKind: null, assigneeId: null, assigneeLabel: '', dueDate: null, priority: 'normal' };

/** Corps POST/PUT /api/tasks d'une tâche de réunion. */
function taskBody(draft: MeetingTaskDraft, startDate: string) {
  const end = draft.dueDate || startDate;
  return {
    title: draft.title,
    start_date: startDate <= end ? startDate : end,
    end_date: end,
    due_date: draft.dueDate,
    priority: draft.priority,
    assignee_kind: draft.assigneeKind,
    assignee_id: draft.assigneeKind === 'membre' ? draft.assigneeId : null,
    assignee_contact_id: draft.assigneeKind === 'entreprise' || draft.assigneeKind === 'cotraitant' ? draft.assigneeId : null,
    assignee_label: draft.assigneeLabel || null,
  };
}

function attrsFromTask(task: Task, draft: MeetingTaskDraft): MeetingTaskAttrs {
  return {
    taskId: task.id,
    title: task.title,
    assigneeKind: draft.assigneeKind,
    assigneeId: draft.assigneeId,
    assigneeLabel: draft.assigneeLabel,
    dueDate: task.due_date || null,
    done: task.status === 'done',
  };
}

export function MeetingNotesEditor({ meetingId, projectId, pendingSync, online, value, onChange, onBlur }: MeetingNotesEditorProps) {
  const { t } = useTranslation();
  const { confirm, dialog: confirmDialog } = useConfirmDialog();
  const editorRef = useRef<Editor | null>(null);
  const [tasks, setTasks] = useState<Map<string, Task>>(new Map());
  const [assignees, setAssignees] = useState<MeetingTaskAssigneeLists | null>(null);
  const [assigneesError, setAssigneesError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const canWriteTasks = online && !pendingSync;

  // Tâches de la réunion telles que le serveur les connaît : un statut changé depuis le Kanban se voit ici.
  useEffect(() => {
    if (pendingSync) return;
    let cancelled = false;
    apiFetch<Task[]>(`/api/tasks?meeting_id=${encodeURIComponent(meetingId)}`)
      .then(list => { if (!cancelled) setTasks(new Map((list || []).map(task => [task.id, task]))); })
      .catch(() => { /* hors ligne : les copies du document suffisent à l'affichage */ });
    return () => { cancelled = true; };
  }, [meetingId, pendingSync]);

  // La copie gardée dans le document suit la tâche (exports et texte brut à jour).
  useEffect(() => {
    const ed = editorRef.current;
    if (!ed || !ed.isEditable || tasks.size === 0) return;
    const { tr } = ed.state;
    ed.state.doc.descendants((node, pos) => {
      if (node.type.name !== MEETING_TASK_NODE) return true;
      const stored = node.attrs as MeetingTaskAttrs;
      const live = liveTaskAttrs(stored, tasks.get(stored.taskId));
      if (live.title !== stored.title || live.done !== stored.done || live.dueDate !== stored.dueDate || live.assigneeLabel !== stored.assigneeLabel) {
        tr.setNodeMarkup(pos, undefined, { ...stored, ...live });
      }
      return false;
    });
    if (tr.docChanged) ed.view.dispatch(tr);
  }, [tasks]);

  const loadAssignees = useCallback(async () => {
    if (assignees) return;
    setAssigneesError(null);
    try {
      setAssignees(await apiFetch<MeetingTaskAssigneeLists>(`/api/meetings/${encodeURIComponent(meetingId)}/task-assignees`));
    } catch (e: unknown) {
      setAssigneesError(e instanceof Error && e.message ? e.message : (t('mtask_assignees_error') as string));
    }
  }, [assignees, meetingId, t]);

  const rememberTask = (task: Task) => setTasks(prev => new Map(prev).set(task.id, task));

  const openCreate = useCallback((ed: Editor) => {
    setActionError(null);
    if (!canWriteTasks) { setActionError(t(pendingSync ? 'mtask_pending_meeting' : 'mtask_offline') as string); return; }
    const insertAt = ed.state.selection.from;
    void loadAssignees();
    setDialog({
      mode: 'create',
      initial: EMPTY_DRAFT,
      submit: async draft => {
        const task = await apiFetch<Task>('/api/tasks', {
          method: 'POST',
          body: JSON.stringify({ ...taskBody(draft, today()), project_id: projectId, meeting_id: meetingId, status: 'todo', progress: 0 }),
        });
        rememberTask(task);
        const pos = Math.min(insertAt, ed.state.doc.content.size);
        ed.chain().focus().insertContentAt(pos, { type: MEETING_TASK_NODE, attrs: attrsFromTask(task, draft) }).run();
        setDialog(null);
      },
    });
  }, [canWriteTasks, loadAssignees, meetingId, pendingSync, projectId, t]);

  const actions: MeetingTaskActions = useMemo(() => ({
    tasksById: tasks,
    disabled: !canWriteTasks,
    toggle: (attrs, update) => {
      const done = !attrs.done;
      setActionError(null);
      update({ done });
      apiFetch<Task>(`/api/tasks/${encodeURIComponent(attrs.taskId)}`, {
        method: 'PUT', body: JSON.stringify({ status: done ? 'done' : 'todo', progress: done ? 100 : 0 }),
      }).then(rememberTask).catch(() => {
        update({ done: attrs.done });
        setActionError(t('mtask_save_error') as string);
      });
    },
    edit: (attrs, update) => {
      setActionError(null);
      void loadAssignees();
      const current = tasks.get(attrs.taskId);
      setDialog({
        mode: 'edit',
        initial: { ...attrs, priority: current?.priority ?? 'normal' },
        submit: async draft => {
          const task = await apiFetch<Task>(`/api/tasks/${encodeURIComponent(attrs.taskId)}`, {
            method: 'PUT', body: JSON.stringify(taskBody(draft, current?.start_date || today())),
          });
          rememberTask(task);
          update(attrsFromTask(task, draft));
          setDialog(null);
        },
      });
    },
    remove: (attrs, deleteNode) => {
      setActionError(null);
      void confirm({
        title: t('mtask_delete_title'),
        message: t('mtask_delete_message', { title: attrs.title }),
        confirmLabel: t('mtask_delete_confirm'),
        cancelLabel: t('mtask_cancel'),
        tone: 'danger',
      }).then(async ok => {
        if (!ok) return;
        try {
          await apiFetch(`/api/tasks/${encodeURIComponent(attrs.taskId)}`, { method: 'DELETE' });
        } catch {
          setActionError(t('mtask_delete_error') as string);
          return;
        }
        setTasks(prev => { const next = new Map(prev); next.delete(attrs.taskId); return next; });
        deleteNode();
      });
    },
  }), [tasks, canWriteTasks, loadAssignees, confirm, t]);

  const extraBlocks: ExtraSlashBlock[] = useMemo(() => [{
    id: 'meeting-task',
    label: t('mtask_slash_label') as string,
    keywords: ['tache', 'action', 'attribuer', 'entreprise', 'cotraitant', 'a faire'],
    icon: IconListCheck,
    run: ed => openCreate(ed),
  }], [openCreate, t]);

  const onReady = useCallback((ed: Editor) => { editorRef.current = ed; }, []);

  return (
    <MeetingTaskContext.Provider value={actions}>
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <p className="text-xs" style={{ color: 'var(--tblr-muted)' }}>{t('mtask_hint')}</p>
        <button
          type="button"
          className="btn btn-secondary text-xs"
          onClick={() => editorRef.current && openCreate(editorRef.current)}
        >
          <IconPlus size={14} aria-hidden />
          {t('mtask_add')}
        </button>
      </div>
      <div
        className="meeting-notes-editor rounded border px-4 py-3"
        style={{ borderColor: 'var(--tblr-border)', background: 'var(--tblr-surface)' }}
        onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) onBlur?.(); }}
      >
        <BlockEditor
          pageId={meetingId}
          value={value}
          onChange={onChange}
          blocks={MEETING_BLOCKS}
          extraExtensions={EXTENSIONS}
          extraBlocks={extraBlocks}
          ariaLabel={t('mtask_editor_label') as string}
          placeholder={t('mtask_placeholder') as string}
          onReady={onReady}
        />
      </div>
      {actionError && <p role="alert" className="mt-2 text-xs" style={{ color: 'var(--tblr-danger)' }}>{actionError}</p>}
      <MeetingTaskDialog
        open={!!dialog}
        mode={dialog?.mode ?? 'create'}
        initial={dialog?.initial ?? EMPTY_DRAFT}
        assignees={assignees}
        assigneesError={assigneesError}
        onClose={() => setDialog(null)}
        onSubmit={draft => dialog ? dialog.submit(draft) : Promise.resolve()}
      />
      {confirmDialog}
    </MeetingTaskContext.Provider>
  );
}
