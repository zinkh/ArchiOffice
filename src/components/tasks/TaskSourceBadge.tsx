import { IconRobot } from '@tabler/icons-react';
import { useTranslation } from 'react-i18next';
import type { Task } from '../../types';

/**
 * Origine d'une tâche née du chantier (CR, OPR, GPA, planning, VISA), en badge discret.
 * Rien pour une tâche saisie à la main.
 */
export function TaskSourceBadge({ task }: { task: Pick<Task, 'source_type' | 'source_ref'> }) {
  const { t } = useTranslation();
  if (!task.source_type) return null;
  const label = task.source_ref?.label || t(`task_source_${task.source_type}`);
  return (
    <span
      className="inline-flex max-w-full items-center gap-1 rounded px-1.5 py-0.5 text-[0.6875rem] font-medium"
      style={{ background: 'var(--tblr-surface-2)', color: 'var(--tblr-muted)', border: '1px solid var(--tblr-border)' }}
      title={t('task_source_auto_hint') as string}
    >
      <IconRobot size={11} aria-hidden="true" className="shrink-0" />
      <span className="truncate">{label}</span>
    </span>
  );
}

export default TaskSourceBadge;
