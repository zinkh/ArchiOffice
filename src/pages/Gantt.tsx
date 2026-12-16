import { useState, useEffect, useRef, useMemo, useCallback, Fragment } from 'react';
import { AnimatePresence } from 'motion/react';
import { useSearchParams } from 'react-router-dom';
import { IconChevronLeft, IconChevronRight, IconZoomIn, IconZoomOut, IconCalendar, IconInfoCircle } from '@tabler/icons-react';
import { addMonths, subMonths, format, startOfMonth, endOfMonth, eachDayOfInterval, isSameDay, isWithinInterval } from 'date-fns';
import { cn } from '../lib/utils';
import type { Project, Milestone, Task } from '../types';
import { useTranslation } from 'react-i18next';
import { apiFetch } from '../lib/api';
import { TaskFormModal, type TaskFormInitial } from '../components/tasks/TaskFormModal';
import { useBarDrag } from '../hooks/useBarDrag';
import PlanningXmlControls from '../components/gantt/PlanningXmlControls';
import type { TeamMember } from '../types';
import { listerEcheances } from '../lib/honorairesApi';
import type { StatutEcheance } from '../lib/honorairesPlanning';

export default function Gantt() {
  const { t } = useTranslation();
  const [projects, setProjects] = useState<Project[]>([]);
  const [milestones, setMilestones] = useState<Milestone[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [viewDate, setViewDate] = useState(new Date());
  const [team, setTeam] = useState<TeamMember[]>([]);
  // Honoraires attendus ce mois-ci, par affaire (lecture facultative : un rôle sans accès aux honoraires ne les voit pas).
  const [honorairesDuMois, setHonorairesDuMois] = useState<Record<string, { montant: number; statut: StatutEcheance }>>({});
  const [modal, setModal] = useState<TaskFormInitial | null>(null);
  const [taskCoords, setTaskCoords] = useState<Record<string, { x: number, y: number, w: number, h: number }>>({});
  const containerRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const updateCoords = () => {
      if (!gridRef.current) return;
      const coords: Record<string, { x: number, y: number, w: number, h: number }> = {};
      const gridRect = gridRef.current.getBoundingClientRect();
      
      tasks.forEach(task => {
        const el = gridRef.current?.querySelector(`[data-task-id="${task.id}"]`);
        if (el) {
          const rect = el.getBoundingClientRect();
          coords[task.id] = {
            x: rect.left - gridRect.left,
            y: rect.top - gridRect.top,
            w: rect.width,
            h: rect.height
          };
        }
      });
      setTaskCoords(coords);
    };

    // Small delay to ensure DOM is rendered
    const timer = setTimeout(updateCoords, 100);
    window.addEventListener('resize', updateCoords);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('resize', updateCoords);
    };
  }, [tasks, projects, viewDate, modal]);

  // Extrait du useEffect pour être rappelable après chaque écriture du modal.
  const load = useCallback(async () => {
    try {
      const [projectsData, milestonesData, tasksData, teamData] = await Promise.all([
        apiFetch('/api/projects'),
        apiFetch('/api/milestones'),
        apiFetch('/api/tasks?exclude_auto=1'),
        apiFetch('/api/team'),
      ]);
      // Une affaire archivée est rangée : elle n'a plus de ligne au planning.
      if (Array.isArray(projectsData)) setProjects(projectsData.filter((p: Project) => !p.archived_at));
      if (Array.isArray(milestonesData)) setMilestones(milestonesData);
      if (Array.isArray(tasksData)) setTasks(tasksData);
      if (Array.isArray(teamData)) setTeam(teamData);
    } catch (err) {
      console.error(err);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    const mois = format(viewDate, 'yyyy-MM');
    let annule = false;
    listerEcheances(mois, mois).then(r => {
      if (annule) return;
      const par: Record<string, { montant: number; statut: StatutEcheance }> = {};
      for (const e of r.echeances) {
        const cur = par[e.project_id];
        // Le statut le moins avancé l'emporte : une affaire dont une part reste à encaisser n'est pas « payée ».
        const ordre: StatutEcheance[] = ['prevu', 'facture', 'paye'];
        const statut = cur && ordre.indexOf(cur.statut) < ordre.indexOf(e.statut) ? cur.statut : e.statut;
        par[e.project_id] = { montant: (cur?.montant ?? 0) + Number(e.montant_ht), statut };
      }
      setHonorairesDuMois(par);
    }).catch(() => { if (!annule) setHonorairesDuMois({}); });
    return () => { annule = true; };
  }, [viewDate]);

  // Lien direct depuis un agent (?open=<id>, voir recordLinks.ts côté
  // serveur) : ouvre la même modale qu'un clic sur la barre de tâche.
  const [searchParams, setSearchParams] = useSearchParams();
  useEffect(() => {
    const openId = searchParams.get('open');
    if (!openId || tasks.length === 0) return;
    const task = tasks.find(t => t.id === openId);
    if (task) setModal({ ...task });
    setSearchParams(prev => { prev.delete('open'); return prev; }, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tasks, searchParams]);

  // Patch minimal : le PUT n'écrit plus que les champs envoyés, inutile donc
  // de renvoyer la ligne entière (ce qui écrasait `dependencies` au passage).
  const handleProgressChange = async (task: Task, newProgress: number) => {
    const original = task;
    setTasks(prev => prev.map(t => t.id === task.id ? { ...t, progress: newProgress } : t));
    try {
      await apiFetch(`/api/tasks/${task.id}`, { method: 'PUT', body: JSON.stringify({ progress: newProgress }) });
    } catch (err) {
      console.error(err);
      setTasks(prev => prev.map(t => t.id === task.id ? original : t));
    }
  };

  // Décale une tâche de `deltaDays` jours, de façon optimiste : la barre
  // prend sa nouvelle place tout de suite, et revient si l'enregistrement
  // échoue.
  const shiftTaskDates = async (taskId: string, deltaDays: number) => {
    const original = tasks.find(t => t.id === taskId);
    if (!original || deltaDays === 0) return;

    const addDays = (dateStr: string, d: number) => {
      const result = new Date(dateStr);
      result.setDate(result.getDate() + d);
      return result.toISOString().split('T')[0];
    };

    const updatedTask: Task = {
      ...original,
      start_date: original.start_date ? addDays(original.start_date, deltaDays) : original.start_date,
      end_date: original.end_date ? addDays(original.end_date, deltaDays) : original.end_date,
    };

    setTasks(prev => prev.map(t => t.id === taskId ? updatedTask : t));

    try {
      await apiFetch(`/api/tasks/${taskId}`, {
        method: 'PUT',
        body: JSON.stringify({ start_date: updatedTask.start_date, end_date: updatedTask.end_date }),
      });
    } catch (err) {
      console.error('Failed to update task dates:', err);
      setTasks(prev => prev.map(t => t.id === taskId ? original : t));
    }
  };

  // Glisser une barre au pointeur (souris et doigt) : elle suit le geste et
  // se cale sur le jour le plus proche au relâché (voir useBarDrag).
  const { drag: barDrag, barProps } = useBarDrag({ onCommit: (id, steps) => { void shiftTaskDates(id, steps); } });

  const getConflictingTaskIds = useMemo(() => {
    const conflictIds = new Set<string>();
    for (let i = 0; i < tasks.length; i++) {
      for (let j = i + 1; j < tasks.length; j++) {
        const a = tasks[i];
        const b = tasks[j];
        if (!a.project_id || !b.project_id || a.project_id !== b.project_id) continue;
        const aStart = a.start_date ? new Date(a.start_date) : null;
        const aEnd = a.end_date ? new Date(a.end_date) : null;
        const bStart = b.start_date ? new Date(b.start_date) : null;
        const bEnd = b.end_date ? new Date(b.end_date) : null;
        if (!aStart || !aEnd || !bStart || !bEnd) continue;
        if (aStart <= bEnd && aEnd >= bStart) {
          conflictIds.add(a.id);
          conflictIds.add(b.id);
        }
      }
    }
    return conflictIds;
  }, [tasks]);

  const days = useMemo(() => {
    const start = startOfMonth(viewDate);
    const end = endOfMonth(viewDate);
    return eachDayOfInterval({ start, end });
  }, [viewDate]);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-semibold" style={{ color: 'var(--tblr-text)' }}>{t('temporal_analysis')}</h2>
          <p className="text-sm" style={{ color: 'var(--tblr-muted)' }}>{t('timeline')}</p>
        </div>
        <div className="flex items-center gap-2 p-1 rounded-lg" style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)' }}>
          <button
            onClick={() => setViewDate(subMonths(viewDate, 1))}
            className="p-2 rounded"
            style={{ color: 'var(--tblr-muted)' }}
            onMouseEnter={e => (e.currentTarget.style.background = 'var(--tblr-surface-2)')}
            onMouseLeave={e => (e.currentTarget.style.background = '')}
          >
            <IconChevronLeft size={18} />
          </button>
          <span className="px-4 font-medium text-sm min-w-[140px] text-center" style={{ color: 'var(--tblr-text)' }}>
            {format(viewDate, 'MMMM yyyy')}
          </span>
          <button
            onClick={() => setViewDate(addMonths(viewDate, 1))}
            className="p-2 rounded"
            style={{ color: 'var(--tblr-muted)' }}
            onMouseEnter={e => (e.currentTarget.style.background = 'var(--tblr-surface-2)')}
            onMouseLeave={e => (e.currentTarget.style.background = '')}
          >
            <IconChevronRight size={18} />
          </button>
        </div>
      </div>

      <PlanningXmlControls projects={projects} tasks={tasks} team={team} onImported={load} />

      <div className="rounded-lg overflow-hidden" style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', boxShadow: 'var(--tblr-shadow)' }}>
        <div className="p-4 flex items-center gap-6 text-xs font-medium" style={{ borderBottom: '1px solid var(--tblr-border)', color: 'var(--tblr-muted)' }}>
          <div className="flex items-center gap-2">
            <div className="w-2 h-2 bg-blue-500 rounded-sm" />
            <span>{t('project_span')}</span>
          </div>
          <div className="flex items-center gap-2">
            <div className="w-2 h-2 bg-purple-500 rounded-sm" />
            <span>{t('task')}</span>
          </div>
          <div className="flex items-center gap-2">
            <div className="w-2 h-2 bg-amber-500 rounded-full" />
            <span>{t('pending_event')}</span>
          </div>
          <div className="flex items-center gap-2">
            <div className="w-2 h-2 bg-green-500 rounded-full" />
            <span>{t('completed_event')}</span>
          </div>
          <div className="ml-auto flex items-center gap-1.5" style={{ color: 'var(--tblr-muted)' }}>
            <IconInfoCircle size={14} />
            <span>{t('scroll_active')}</span>
          </div>
        </div>
        <div className="overflow-x-auto" ref={containerRef}>
          <div className="min-w-[1000px] p-6 relative" ref={gridRef}>
            {/* Dependency Lines SVG Overlay */}
            <svg className="absolute inset-0 pointer-events-none z-0 w-full h-full">
              <defs>
                <marker
                  id="arrowhead"
                  markerWidth="10"
                  markerHeight="7"
                  refX="9"
                  refY="3.5"
                  orient="auto"
                >
                  <polygon points="0 0, 10 3.5, 0 7" fill="#a855f7" opacity="0.5" />
                </marker>
              </defs>
              {tasks.map(task => {
                const toCoord = taskCoords[task.id];
                if (!toCoord) return null;

                return (task.dependencies || []).map(depId => {
                  const fromCoord = taskCoords[depId];
                  if (!fromCoord) return null;

                  // Calculate path
                  const startX = fromCoord.x + fromCoord.w;
                  const startY = fromCoord.y + fromCoord.h / 2;
                  const endX = toCoord.x;
                  const endY = toCoord.y + toCoord.h / 2;

                  // Simple elbow connector
                  const midX = startX + (endX - startX) / 2;

                  return (
                    <path
                      key={`${depId}-${task.id}`}
                      d={`M ${startX} ${startY} L ${midX} ${startY} L ${midX} ${endY} L ${endX} ${endY}`}
                      fill="none"
                      stroke="#a855f7"
                      strokeWidth="1.5"
                      strokeOpacity="0.3"
                      markerEnd="url(#arrowhead)"
                    />
                  );
                });
              })}
            </svg>

            <div className="grid grid-cols-[200px_1fr] gap-0 relative z-10">
              {/* Header */}
              <div className="py-4 font-semibold text-sm" style={{ borderBottom: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' }}>
                {t('project_task')}
              </div>
              <div className="flex" style={{ borderBottom: '1px solid var(--tblr-border)' }}>
                {days.map(day => (
                  <div
                    key={day.toISOString()}
                    className="flex-1 min-w-[30px] text-center text-[0.6875rem] py-4"
                    style={{
                      borderLeft: '1px solid var(--tblr-border)',
                      background: isSameDay(day, new Date()) ? 'var(--tblr-primary-lt)' : undefined,
                      color: isSameDay(day, new Date()) ? 'var(--tblr-primary)' : 'var(--tblr-muted)',
                      fontWeight: isSameDay(day, new Date()) ? 'bold' : undefined,
                    }}
                  >
                    {format(day, 'd')}
                  </div>
                ))}
              </div>

              {/* Projects and Tasks */}
              {projects.map(project => {
                const projectStart = new Date(project.start_date);
                const projectEnd = new Date(project.end_date);
                const projectTasks = tasks.filter(t => t.project_id === project.id);
                
                return (
                  <Fragment key={project.id}>
                    <div className="py-4 pr-4" style={{ borderBottom: '1px solid var(--tblr-border)', background: 'var(--tblr-surface-2)' }}>
                      <div className="font-medium text-sm truncate" style={{ color: 'var(--tblr-text)' }}>{project.name}</div>
                      <div className="text-xs" style={{ color: 'var(--tblr-muted)' }}>{project.client}</div>
                      {honorairesDuMois[project.id] && (
                        <div className="text-xs font-medium" style={{ color: honorairesDuMois[project.id].statut === 'paye' ? 'var(--tblr-success)' : honorairesDuMois[project.id].statut === 'facture' ? 'var(--tblr-warning)' : 'var(--tblr-primary)' }}>
                          {t('gantt_honoraires_mois', 'Honoraires ce mois')} : {honorairesDuMois[project.id].montant.toLocaleString('fr-FR', { maximumFractionDigits: 0 })}{'\u00A0'}€
                        </div>
                      )}
                    </div>
                    <div className="flex relative py-4" style={{ borderBottom: '1px solid var(--tblr-border)', background: 'var(--tblr-surface-2)' }}>
                      {days.map(day => (
                        <div
                          key={day.toISOString()}
                          className="flex-1 min-w-[30px]"
                          style={{
                            borderLeft: '1px solid var(--tblr-border)',
                            background: isSameDay(day, new Date()) ? 'var(--tblr-primary-lt)' : undefined,
                            opacity: isSameDay(day, new Date()) ? 0.4 : undefined,
                          }}
                        />
                      ))}
                      
                      {/* Project Bar */}
                      {isWithinInterval(projectStart, { start: startOfMonth(viewDate), end: endOfMonth(viewDate) }) || 
                       isWithinInterval(projectEnd, { start: startOfMonth(viewDate), end: endOfMonth(viewDate) }) ||
                       (projectStart < startOfMonth(viewDate) && projectEnd > endOfMonth(viewDate)) ? (
                        <div 
                          className="absolute top-1/2 -translate-y-1/2 h-6 rounded-full bg-blue-500 dark:bg-blue-600 shadow-sm flex items-center px-3 overflow-hidden"
                          style={{
                            left: `${Math.max(0, (projectStart.getTime() - startOfMonth(viewDate).getTime()) / (endOfMonth(viewDate).getTime() - startOfMonth(viewDate).getTime()) * 100)}%`,
                            width: `${Math.min(100, (projectEnd.getTime() - projectStart.getTime()) / (endOfMonth(viewDate).getTime() - startOfMonth(viewDate).getTime()) * 100)}%`
                          }}
                        >
                          <span className="text-[0.6875rem] font-medium text-white whitespace-nowrap">{project.status}</span>
                        </div>
                      ) : null}
                    </div>

                    {/* Tasks */}
                    {projectTasks.map(task => {
                      const taskStart = new Date(task.start_date);
                      const taskEnd = new Date(task.end_date);
                      return (
                        <Fragment key={task.id}>
                          <div className="py-2 pr-4 pl-6" style={{ borderBottom: '1px solid var(--tblr-border)' }}>
                            <div className="text-xs truncate" style={{ color: 'var(--tblr-text)' }}>{task.title}</div>
                          </div>
                          <div className="flex relative py-2" style={{ borderBottom: '1px solid var(--tblr-border)' }}>
                            {days.map(day => (
                              <div
                                key={day.toISOString()}
                                className="flex-1 min-w-[30px]"
                                style={{
                                  borderLeft: '1px solid var(--tblr-border)',
                                  background: isSameDay(day, new Date()) ? 'var(--tblr-primary-lt)' : undefined,
                                  opacity: isSameDay(day, new Date()) ? 0.3 : undefined,
                                }}
                              />
                            ))}
                            
                            {/* Task Bar */}
                            {isWithinInterval(taskStart, { start: startOfMonth(viewDate), end: endOfMonth(viewDate) }) || 
                             isWithinInterval(taskEnd, { start: startOfMonth(viewDate), end: endOfMonth(viewDate) }) ||
                             (taskStart < startOfMonth(viewDate) && taskEnd > endOfMonth(viewDate)) ? (
                              <div
                                data-task-id={task.id}
                                {...barProps(task.id, days.length)}
                                className={cn(
                                  "absolute top-1/2 -translate-y-1/2 h-5 rounded-full bg-purple-200 dark:bg-purple-900/40 shadow-sm flex items-center overflow-hidden cursor-grab active:cursor-grabbing group",
                                  getConflictingTaskIds.has(task.id) && "ring-2 ring-orange-400 ring-offset-1"
                                )}
                                onClick={() => setModal({ ...task })}
                                style={{
                                  left: `${Math.max(0, (taskStart.getTime() - startOfMonth(viewDate).getTime()) / (endOfMonth(viewDate).getTime() - startOfMonth(viewDate).getTime()) * 100)}%`,
                                  width: `${Math.min(100, (taskEnd.getTime() - taskStart.getTime()) / (endOfMonth(viewDate).getTime() - startOfMonth(viewDate).getTime()) * 100)}%`
                                }}
                              >
                                {/* Progress Fill */}
                                <div 
                                  className="absolute inset-0 bg-purple-500 dark:bg-purple-600 origin-left transition-transform duration-300 ease-[var(--ease-out)]"
                                  style={{ transform: `scaleX(${Math.min(100, Math.max(0, task.progress || 0)) / 100})` }}
                                />
                                
                                {/* Content Overlay */}
                                <div className="relative z-10 w-full flex items-center justify-between px-2">
                                  <span className="text-[0.6875rem] font-bold text-white drop-shadow-sm flex items-center gap-0.5">
                                    {getConflictingTaskIds.has(task.id) && <span title="Date conflict">⚠️</span>}
                                    {barDrag?.id === task.id
                                      ? t('gantt_shift_days', { count: barDrag.steps, sign: barDrag.steps > 0 ? '+' : '' })
                                      : `${task.progress}%`}
                                  </span>

                                  <input
                                    type="range"
                                    min="0"
                                    max="100"
                                    value={task.progress}
                                    onChange={(e) => handleProgressChange(task, parseInt(e.target.value))}
                                    onClick={(e) => e.stopPropagation()}
                                    className="w-10 h-1 opacity-0 group-hover:opacity-100 transition-opacity accent-white cursor-ew-resize"
                                    title={t('update_progress')}
                                  />
                                </div>
                              </div>
                            ) : null}
                          </div>
                        </Fragment>
                      );
                    })}
                  </Fragment>
                );
              })}
            </div>
          </div>
        </div>
      </div>
      <AnimatePresence>
        {modal && (
          <TaskFormModal key="task-form-modal"
            initial={modal}
            projects={projects}
            team={team}
            allTasks={tasks}
            onClose={() => setModal(null)}
            onSaved={() => { setModal(null); load(); }}
            onDeleted={() => { setModal(null); load(); }}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
