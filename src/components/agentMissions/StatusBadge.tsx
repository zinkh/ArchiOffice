// Statut d'une mission : un point et un libellé. La couleur ne sert qu'à « à valider » et « échec ».
import { STATUS_LABEL, statusTone, type StatusTone } from './missionLabels';

const DOT: Record<StatusTone, string> = {
  action: 'var(--tblr-text)',
  progress: 'var(--tblr-muted)',
  done: 'var(--tblr-success)',
  error: 'var(--tblr-danger)',
  muted: 'var(--tblr-border)',
};

export function StatusBadge({ status }: { status: string }) {
  const tone = statusTone(status);
  return (
    <span className="inline-flex items-center gap-1.5 text-[0.6875rem] font-semibold uppercase tracking-[0.04em]"
      style={{ color: tone === 'action' ? 'var(--tblr-text)' : 'var(--tblr-muted)' }}>
      <span aria-hidden className="h-1.5 w-1.5 rounded-full" style={{ background: DOT[tone] }} />
      {STATUS_LABEL[status] || status}
    </span>
  );
}
