import { useMemo, useRef, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { IconPlus } from '@tabler/icons-react';
import { useDragToZone } from '../../hooks/useDragToZone';
import { TaskCard } from './TaskCard';
import { getTaskStatus } from './taskDisplay';
import type { Project, Task, TaskStatus, TeamMember } from '../../types';

export const TASK_BOARD_COLUMNS: { id: TaskStatus; labelKey: string; headerColor: string; headerBg: string }[] = [
  { id: 'todo',        labelKey: 'kanban_col_todo',        headerColor: 'var(--tblr-muted)',   headerBg: 'var(--tblr-surface-2)' },
  { id: 'in_progress', labelKey: 'kanban_col_in_progress', headerColor: 'var(--tblr-primary)', headerBg: 'var(--tblr-primary-lt)' },
  { id: 'review',      labelKey: 'kanban_col_review',      headerColor: '#e67700',             headerBg: '#fff3bf' },
  { id: 'done',        labelKey: 'kanban_col_done',        headerColor: 'var(--tblr-success)', headerBg: '#d3f9d8' },
];

export interface TaskBoardProps {
  tasks: Task[];
  projects: Project[];
  team: TeamMember[];
  onOpen: (task: Task) => void;
  onCreate: (status: TaskStatus) => void;
  onDrop: (taskId: string, status: TaskStatus) => void;
  /** Colonnes affichées (toutes par défaut). L'onglet Tâches d'une affaire masque « Terminé » par défaut. */
  columns?: TaskStatus[];
  hideProject?: boolean;
  /** Conteneur qui défile pendant le glisser ; à défaut, le tableau a le sien. */
  scrollRef?: RefObject<HTMLDivElement | null>;
}

/**
 * Tableau Kanban des tâches : colonnes par statut et glisser-déposer au pointeur
 * (useDragToZone). Partagé par la page Tableau Kanban et l'onglet Tâches d'une affaire.
 */
export function TaskBoard({ tasks, projects, team, onOpen, onCreate, onDrop, columns, hideProject, scrollRef }: TaskBoardProps) {
  const { t } = useTranslation();
  const ownScrollRef = useRef<HTMLDivElement>(null);
  // `project` : une carte lancée vers la colonne voisine y termine sa course.
  const { drag, itemProps, zoneProps } = useDragToZone<TaskStatus>({ onDrop, project: true, scrollRef: scrollRef ?? ownScrollRef });

  const projectNameById = useMemo(() => new Map(projects.map(p => [p.id, p.name])), [projects]);
  const memberNameById = useMemo(() => new Map(team.map(m => [m.id, m.name || m.email])), [team]);
  const visibleColumns = columns ? TASK_BOARD_COLUMNS.filter(c => columns.includes(c.id)) : TASK_BOARD_COLUMNS;

  const board = (
    <div className="flex gap-4 min-w-max h-full">
      {visibleColumns.map(col => {
        const colTasks = tasks.filter(task => getTaskStatus(task) === col.id);
        const isOver = !!drag && drag.over === col.id && drag.source !== col.id;
        return (
          <div
            key={col.id}
            className="flex flex-col w-72 rounded-lg transition-colors duration-150"
            style={{
              background: col.headerBg,
              outline: isOver ? '2px solid var(--tblr-primary)' : 'none',
              outlineOffset: '-2px',
            }}
            {...zoneProps(col.id)}
          >
            <div className="flex items-center justify-between p-3" style={{ borderBottom: '1px solid rgba(0,0,0,0.06)' }}>
              <span className="text-sm font-semibold" style={{ color: col.headerColor }}>{t(col.labelKey)}</span>
              <div className="flex items-center gap-1.5">
                <span
                  className="text-xs font-medium px-2 py-0.5 rounded-full"
                  style={{ background: 'var(--tblr-surface)', color: 'var(--tblr-muted)', boxShadow: 'var(--tblr-shadow)' }}
                >
                  {colTasks.length}
                </span>
                <button
                  type="button"
                  onClick={() => onCreate(col.id)}
                  title={t('kanban_add_to_column') as string}
                  aria-label={t('kanban_add_to_column') as string}
                  className="rounded p-1 transition-colors hover:bg-[var(--tblr-surface)]"
                  style={{ color: col.headerColor }}
                >
                  <IconPlus size={14} />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-2 space-y-2 min-h-24">
              {colTasks.map(task => (
                <TaskCard
                  key={task.id}
                  task={task}
                  projectName={task.project_id ? projectNameById.get(task.project_id) : undefined}
                  assigneeName={task.assignee_id ? memberNameById.get(task.assignee_id) : task.assignee_label || undefined}
                  isDragging={drag?.id === task.id}
                  isDone={col.id === 'done'}
                  hideProject={hideProject}
                  onClick={() => onOpen(task)}
                  dragProps={itemProps(task.id, col.id)}
                />
              ))}
              {/* Emplacement où la carte va tomber : elle rejoint le bas
                  de la colonne, l'ordre à l'intérieur d'une colonne
                  n'étant pas enregistré. */}
              {isOver && colTasks.length > 0 && (
                <div
                  className="rounded-lg"
                  style={{ height: drag!.height, border: '2px dashed var(--tblr-primary)', background: 'var(--tblr-primary-lt)' }}
                />
              )}
              {colTasks.length === 0 && (
                <div
                  className="rounded-lg p-4 text-center transition-colors"
                  style={{
                    border: `2px dashed ${isOver ? 'var(--tblr-primary)' : 'var(--tblr-border)'}`,
                    background: isOver ? 'var(--tblr-primary-lt)' : 'transparent',
                  }}
                >
                  <p className="text-xs" style={{ color: 'var(--tblr-muted)' }}>{t('kanban_drop_here')}</p>
                </div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );

  if (scrollRef) return board;
  return <div ref={ownScrollRef} className="overflow-x-auto pb-2">{board}</div>;
}

export default TaskBoard;
