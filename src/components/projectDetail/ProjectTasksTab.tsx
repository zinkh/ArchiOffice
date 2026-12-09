import { useState, useMemo, useEffect, useRef } from 'react';
import { AnimatePresence } from 'motion/react';
import { useTranslation } from 'react-i18next';
import { IconPlus, IconChecklist, IconProgress, IconAlertTriangle } from '@tabler/icons-react';
import { parseISO, isPast } from 'date-fns';
import { useTasks } from '../../hooks/useTasks';
import { useUser } from '../../UserContext';
import { apiFetch } from '../../lib/api';
import { cn } from '../../lib/utils';
import { StatTile } from '../ui/StatTile';
import { PillTabs } from '../ui/PillTabs';
import { ErrorState, ListSkeleton } from '../DataState';
import { TaskBoard } from '../tasks/TaskBoard';
import { TaskListView } from '../tasks/TaskListView';
import { TaskFormModal, type TaskFormInitial } from '../tasks/TaskFormModal';
import { getTaskStatus, taskDeadline } from '../tasks/taskDisplay';
import { TASK_SOURCE_TYPES } from '../../lib/taskSync';
import type { Project, Task, TaskStatus } from '../../types';

export interface ProjectTasksTabProps {
  projectId: string;
  /** Le projet courant, pour que le sélecteur de la modale affiche son nom. */
  projects: Project[];
}

type View = 'board' | 'list';
type StatusFilter = 'open' | 'all' | 'done';
type TileFilter = 'todo' | 'in_progress' | 'overdue' | null;

const VIEW_KEY = 'projectTasks:view';
const OPEN_COLUMNS: TaskStatus[] = ['todo', 'in_progress', 'review'];

function readView(): View {
  try { return localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'board'; } catch { return 'board'; }
}

const isOverdue = (task: Task) => {
  const deadline = taskDeadline(task);
  return getTaskStatus(task) !== 'done' && !!deadline && isPast(parseISO(deadline));
};

/**
 * Onglet TÂCHES d'une fiche projet : même tableau Kanban et même liste que la page Tableau
 * Kanban, tâches ouvertes seules par défaut. Les tâches nées du chantier (observations des CR,
 * réserves OPR et GPA, jalons du planning, pièces à viser) sont synchronisées à l'ouverture
 * (server/taskSync.ts) puis après chaque écriture d'une source.
 */
export default function ProjectTasksTab({ projectId, projects }: ProjectTasksTabProps) {
  const { t } = useTranslation();
  const { currentUser } = useUser();
  const { tasks, team, loading, error, reload, moveTask } = useTasks({ projectId, withTeam: true });
  const [modal, setModal] = useState<TaskFormInitial | null>(null);
  const [writeError, setWriteError] = useState<string | null>(null);
  const [syncError, setSyncError] = useState(false);
  const [view, setView] = useState<View>(readView);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('open');
  const [tileFilter, setTileFilter] = useState<TileFilter>(null);
  const [sourceFilter, setSourceFilter] = useState('all');
  const [assigneeFilter, setAssigneeFilter] = useState('all');
  const reloadRef = useRef(reload);
  reloadRef.current = reload;

  // Synchronisation des tâches automatiques, puis relecture si quelque chose a changé.
  useEffect(() => {
    let cancelled = false;
    setSyncError(false);
    apiFetch<{ available: boolean; created: number; updated: number; deleted: number }>(`/api/projects/${projectId}/tasks/sync`, { method: 'POST' })
      .then(result => {
        if (!cancelled && result && (result.created || result.updated || result.deleted)) reloadRef.current();
      })
      .catch(() => { if (!cancelled) setSyncError(true); });
    return () => { cancelled = true; };
  }, [projectId]);

  const changeView = (next: View) => {
    setView(next);
    try { localStorage.setItem(VIEW_KEY, next); } catch { /* préférence locale facultative */ }
  };

  const stats = useMemo(() => {
    let todo = 0;
    let inProgress = 0;
    let overdue = 0;
    let done = 0;
    for (const task of tasks) {
      const status = getTaskStatus(task);
      if (status === 'todo') todo++;
      if (status === 'in_progress' || status === 'review') inProgress++;
      if (status === 'done') done++;
      if (isOverdue(task)) overdue++;
    }
    return { todo, inProgress, overdue, done };
  }, [tasks]);

  const filtered = useMemo(() => tasks.filter(task => {
    const status = getTaskStatus(task);
    if (statusFilter === 'open' && status === 'done') return false;
    if (statusFilter === 'done' && status !== 'done') return false;
    if (tileFilter === 'todo' && status !== 'todo') return false;
    if (tileFilter === 'in_progress' && status !== 'in_progress' && status !== 'review') return false;
    if (tileFilter === 'overdue' && !isOverdue(task)) return false;
    if (sourceFilter === 'manual' ? !!task.source_type : sourceFilter !== 'all' && task.source_type !== sourceFilter) return false;
    if (assigneeFilter === 'me' ? task.assignee_id !== currentUser?.id
      : assigneeFilter === 'none' ? !!task.assignee_id
      : assigneeFilter !== 'all' && task.assignee_id !== assigneeFilter) return false;
    return true;
  }), [tasks, statusFilter, tileFilter, sourceFilter, assigneeFilter, currentUser?.id]);

  const presentSources = useMemo(() => new Set(tasks.map(task => task.source_type).filter(Boolean)), [tasks]);

  const today = new Date().toISOString().slice(0, 10);
  const afterWrite = () => { setModal(null); reload(); };
  const openCreate = (status: TaskStatus = 'todo') => setModal({ project_id: projectId, status, start_date: today, end_date: today });

  const handleMove = (taskId: string, status: TaskStatus) => {
    setWriteError(null);
    moveTask(taskId, status).catch(err => setWriteError(err?.message || (t('task_move_error') as string)));
  };

  const toggleTile = (tile: Exclude<TileFilter, null>) => {
    setTileFilter(prev => (prev === tile ? null : tile));
    setStatusFilter('open');
  };

  const columns = statusFilter === 'open' ? OPEN_COLUMNS : statusFilter === 'done' ? (['done'] as TaskStatus[]) : undefined;
  const selectCls = 'tblr-input text-sm py-1.5';

  const tile = (id: Exclude<TileFilter, null>, label: string, value: number, icon: typeof IconChecklist, color: 'blue' | 'amber' | 'red' | 'neutral') => (
    <button
      type="button"
      onClick={() => toggleTile(id)}
      aria-pressed={tileFilter === id}
      className={cn('rounded-lg text-left transition-shadow', tileFilter === id && 'ring-2 ring-[var(--tblr-primary)]')}
    >
      <StatTile label={label} value={value} icon={icon} color={color} className="h-full" />
    </button>
  );

  return (
    <div className="mt-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="grid grid-cols-3 gap-2 sm:gap-3 w-full sm:w-auto sm:flex-1 max-w-xl">
          {tile('todo', t('project_tasks_todo'), stats.todo, IconChecklist, 'blue')}
          {tile('in_progress', t('project_tasks_in_progress'), stats.inProgress, IconProgress, 'amber')}
          {tile('overdue', t('project_tasks_overdue'), stats.overdue, IconAlertTriangle, stats.overdue > 0 ? 'red' : 'neutral')}
        </div>
        <button type="button" onClick={() => openCreate()} className="btn btn-primary shrink-0 ml-auto">
          <IconPlus size={16} /> {t('kanban_new_task')}
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <PillTabs
          ariaLabel={t('project_tasks_view_label') as string}
          activeId={view}
          onChange={id => changeView(id as View)}
          tabs={[{ id: 'board', label: t('kanban_view_board') }, { id: 'list', label: t('kanban_view_list') }]}
        />
        <PillTabs
          ariaLabel={t('project_tasks_status_label') as string}
          activeId={statusFilter}
          onChange={id => { setStatusFilter(id as StatusFilter); setTileFilter(null); }}
          tabs={[
            { id: 'open', label: t('project_tasks_filter_open') },
            { id: 'all', label: t('project_tasks_filter_all') },
            { id: 'done', label: `${t('project_tasks_filter_done')} (${stats.done})` },
          ]}
        />
        <select value={sourceFilter} onChange={e => setSourceFilter(e.target.value)} className={selectCls} aria-label={t('project_tasks_all_sources') as string}>
          <option value="all">{t('project_tasks_all_sources')}</option>
          <option value="manual">{t('project_tasks_source_manual')}</option>
          {TASK_SOURCE_TYPES.filter(s => presentSources.has(s) || sourceFilter === s).map(s => (
            <option key={s} value={s}>{t(`task_source_${s}`)}</option>
          ))}
        </select>
        <select value={assigneeFilter} onChange={e => setAssigneeFilter(e.target.value)} className={selectCls} aria-label={t('kanban_all_assignees') as string}>
          <option value="all">{t('kanban_all_assignees')}</option>
          {currentUser?.id && <option value="me">{t('project_tasks_assignee_me')}</option>}
          <option value="none">{t('task_unassigned')}</option>
          {team.map(m => <option key={m.id} value={m.id}>{m.name || m.email}</option>)}
        </select>
        {statusFilter === 'open' && view === 'board' && stats.done > 0 && (
          <button type="button" onClick={() => setStatusFilter('all')} className="text-xs hover:underline ml-auto" style={{ color: 'var(--tblr-primary)' }}>
            {t('project_tasks_show_done', { count: stats.done })}
          </button>
        )}
      </div>

      {writeError && <p className="text-xs" style={{ color: 'var(--tblr-danger)' }}>{writeError}</p>}
      {syncError && <p className="text-xs" style={{ color: 'var(--tblr-muted)' }}>{t('project_tasks_sync_error')}</p>}

      {loading ? (
        <ListSkeleton rows={4} />
      ) : error ? (
        <ErrorState message={error} onRetry={reload} />
      ) : view === 'list' ? (
        <TaskListView
          tasks={filtered}
          projects={projects}
          team={team}
          hideProject
          onOpen={task => setModal({ ...task })}
          onStatusChange={(task, status) => handleMove(task.id, status)}
          emptyLabel={t(statusFilter === 'open' ? 'project_tasks_empty_open' : 'project_tasks_empty') as string}
        />
      ) : (
        <TaskBoard
          tasks={filtered}
          projects={projects}
          team={team}
          hideProject
          columns={columns}
          onOpen={task => setModal({ ...task })}
          onCreate={openCreate}
          onDrop={handleMove}
        />
      )}

      <AnimatePresence>
        {modal && (
          <TaskFormModal key="task-form-modal"
            initial={modal}
            projects={projects}
            team={team}
            allTasks={tasks}
            lockProject
            onClose={() => setModal(null)}
            onSaved={afterWrite}
            onDeleted={afterWrite}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
