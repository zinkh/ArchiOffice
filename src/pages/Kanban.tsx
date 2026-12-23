import { useState, useMemo, useRef } from 'react';
import { AnimatePresence } from 'motion/react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { IconLayoutKanban, IconSearch, IconPlus } from '@tabler/icons-react';
import { useTasks } from '../hooks/useTasks';
import { PillTabs } from '../components/ui/PillTabs';
import { ErrorState, ListSkeleton } from '../components/DataState';
import { TaskBoard } from '../components/tasks/TaskBoard';
import { TaskListView } from '../components/tasks/TaskListView';
import { TaskFormModal, type TaskFormInitial } from '../components/tasks/TaskFormModal';
import { TASK_PRIORITIES } from '../schemas/task.schema';
import type { Task, TaskStatus } from '../types';

export default function Kanban() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { tasks, projects, team, loading, error, reload, moveTask } = useTasks({ withProjects: true, withTeam: true });

  const [view, setView] = useState<'board' | 'list'>('board');
  const [filterProject, setFilterProject] = useState('all');
  const [filterAssignee, setFilterAssignee] = useState('all');
  const [filterPriority, setFilterPriority] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [modal, setModal] = useState<TaskFormInitial | null>(null);
  const [moveError, setMoveError] = useState<string | null>(null);

  const filteredTasks = useMemo(() => tasks.filter(task => {
    if (filterProject === 'none' ? !!task.project_id : filterProject !== 'all' && task.project_id !== filterProject) return false;
    if (filterAssignee === 'none' ? !!task.assignee_id : filterAssignee !== 'all' && task.assignee_id !== filterAssignee) return false;
    if (filterPriority !== 'all' && (task.priority || 'normal') !== filterPriority) return false;
    if (searchQuery && !task.title?.toLowerCase().includes(searchQuery.toLowerCase())) return false;
    return true;
  }), [tasks, filterProject, filterAssignee, filterPriority, searchQuery]);

  const handleDrop = (id: string, col: TaskStatus) => {
    setMoveError(null);
    // moveTask met la carte dans sa nouvelle colonne avant même l'appel
    // réseau : la carte glissée peut ainsi s'y poser tout de suite.
    moveTask(id, col).catch((err: any) => {
      // moveTask a déjà remis la carte dans sa colonne d'origine — reste à
      // le dire, l'ancienne version échouait en silence.
      setMoveError(err?.message || (t('task_move_error') as string));
    });
  };

  // Glisser-déposer au pointeur (souris et doigt) : voir TaskBoard et useDragToZone.
  const boardScrollRef = useRef<HTMLDivElement>(null);

  const today = new Date().toISOString().slice(0, 10);
  const openCreate = (status: TaskStatus) => setModal({
    status,
    start_date: today,
    end_date: today,
    project_id: filterProject !== 'all' && filterProject !== 'none' ? filterProject : null,
    assignee_id: filterAssignee !== 'all' && filterAssignee !== 'none' ? filterAssignee : null,
  });

  const openEdit = (task: Task) => setModal({ ...task });
  const closeModal = () => setModal(null);
  const afterWrite = () => { setModal(null); reload(); };

  const inputStyle = {
    background: 'var(--tblr-surface)',
    border: '1px solid var(--tblr-border)',
    color: 'var(--tblr-text)',
  } as React.CSSProperties;

  return (
    <div className="flex flex-col h-full">
      {/* Header */}
      <div className="p-4" style={{ background: 'var(--tblr-surface)', borderBottom: '1px solid var(--tblr-border)' }}>
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-center gap-3">
            <IconLayoutKanban size={22} style={{ color: 'var(--tblr-primary)' }} />
            <h1 className="text-xl font-bold" style={{ color: 'var(--tblr-text)' }}>{t('kanban_title')}</h1>
            <PillTabs
              activeId={view}
              onChange={id => setView(id as 'board' | 'list')}
              tabs={[
                { id: 'board', label: t('kanban_view_board') },
                { id: 'list', label: t('kanban_view_list') },
              ]}
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <IconSearch size={16} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--tblr-muted)' }} />
              <input
                type="text"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                aria-label={t('kanban_search_placeholder') as string}
                placeholder={t('kanban_search_placeholder') as string}
                className="w-full sm:w-44 min-h-11 pl-9 pr-3 py-2 text-sm rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--tblr-primary)]"
                style={inputStyle}
              />
            </div>
            <select aria-label={t('kanban_all_projects') as string} value={filterProject} onChange={e => setFilterProject(e.target.value)} className="min-h-11 px-3 py-2 text-sm rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--tblr-primary)]" style={inputStyle}>
              <option value="all">{t('kanban_all_projects')}</option>
              <option value="none">{t('task_no_project')}</option>
              {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            <select aria-label={t('kanban_all_assignees') as string} value={filterAssignee} onChange={e => setFilterAssignee(e.target.value)} className="min-h-11 px-3 py-2 text-sm rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--tblr-primary)]" style={inputStyle}>
              <option value="all">{t('kanban_all_assignees')}</option>
              <option value="none">{t('task_unassigned')}</option>
              {team.map(m => <option key={m.id} value={m.id}>{m.name || m.email}</option>)}
            </select>
            <select aria-label={t('kanban_all_priorities') as string} value={filterPriority} onChange={e => setFilterPriority(e.target.value)} className="min-h-11 px-3 py-2 text-sm rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--tblr-primary)]" style={inputStyle}>
              <option value="all">{t('kanban_all_priorities')}</option>
              {TASK_PRIORITIES.map(p => <option key={p} value={p}>{t(`task_priority_${p}`)}</option>)}
            </select>
            <button
              type="button"
              onClick={() => openCreate('todo')}
              className="flex items-center gap-1.5 px-3 py-2 text-sm rounded-lg font-medium bg-blue-600 text-white hover:bg-blue-700 transition-colors"
            >
              <IconPlus size={16} /> {t('kanban_new_task')}
            </button>
          </div>
        </div>
        {moveError && (
          <p className="mt-2 text-xs" style={{ color: 'var(--tblr-danger)' }}>{moveError}</p>
        )}
      </div>

      <div ref={boardScrollRef} className="flex-1 overflow-auto p-4 pb-2" style={{ background: 'var(--tblr-bg)' }}>
        {loading ? (
          <ListSkeleton rows={5} />
        ) : error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : view === 'list' ? (
          <TaskListView
            tasks={filteredTasks}
            projects={projects}
            team={team}
            onOpen={openEdit}
            onStatusChange={(task, status) => { moveTask(task.id, status).catch(err => setMoveError(err?.message || (t('task_move_error') as string))); }}
          />
        ) : (
          <TaskBoard
            tasks={filteredTasks}
            projects={projects}
            team={team}
            onOpen={openEdit}
            onCreate={openCreate}
            onDrop={handleDrop}
            scrollRef={boardScrollRef}
          />
        )}
      </div>

      <AnimatePresence>
        {modal && (
          <TaskFormModal key="task-form-modal"
            initial={modal}
            projects={projects}
            team={team}
            allTasks={tasks}
            onClose={closeModal}
            onSaved={afterWrite}
            onDeleted={afterWrite}
            onOpenProject={id => navigate(`/projects/${id}`)}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
