import { useEffect } from 'react';
import { IconSend, IconCheck, IconAlertTriangle, IconX } from '@tabler/icons-react';
import { diffusionLabel, diffusionProgress, dismissDiffusionJob, useDiffusionJobs, type DiffusionJob } from '../../lib/diffusionJobs';

const AUTO_DISMISS_MS = 7000;

function JobCard({ job }: { job: DiffusionJob }) {
  const ended = job.phase === 'done' || job.phase === 'partial' || job.phase === 'error';
  const progress = diffusionProgress(job);
  const failed = job.phase === 'error' || job.phase === 'partial';

  // Un envoi réussi s'efface seul ; un échec reste affiché jusqu'à fermeture.
  useEffect(() => {
    if (job.phase !== 'done') return;
    const timer = setTimeout(() => dismissDiffusionJob(job.id), AUTO_DISMISS_MS);
    return () => clearTimeout(timer);
  }, [job.id, job.phase]);

  const Icon = job.phase === 'done' ? IconCheck : failed ? IconAlertTriangle : IconSend;

  return (
    <div
      role={ended ? 'alert' : 'status'}
      aria-live={ended ? 'assertive' : 'polite'}
      className="w-80 max-w-[calc(100vw-2rem)] rounded-lg px-3 py-2.5"
      style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', boxShadow: 'var(--tblr-shadow)' }}
    >
      <div className="flex items-start gap-2">
        <Icon
          size={18}
          className={`mt-0.5 shrink-0 ${ended ? '' : 'diffusion-plane'}`}
          style={{ color: job.phase === 'done' ? 'var(--tblr-success)' : failed ? 'var(--tblr-danger)' : 'var(--tblr-text)' }}
          aria-hidden
        />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-[var(--tblr-text)]">Compte-rendu n° {job.reportNumber}</p>
          <p className="text-xs text-[var(--tblr-muted)]">{diffusionLabel(job)}</p>
        </div>
        {ended && (
          <button
            type="button"
            onClick={() => dismissDiffusionJob(job.id)}
            aria-label="Fermer"
            className="shrink-0 size-7 flex items-center justify-center rounded text-[var(--tblr-muted)] hover:bg-[var(--tblr-surface-2)]"
          >
            <IconX size={14} />
          </button>
        )}
      </div>
      <div
        role="progressbar"
        aria-label="Avancement de l'envoi"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={progress === null ? undefined : Math.round(progress * 100)}
        className="diffusion-track mt-2"
      >
        {progress === null
          ? <div className="diffusion-fill diffusion-fill-indeterminate" />
          : <div className={`diffusion-fill ${ended ? '' : 'diffusion-fill-active'}`} style={{ width: `${progress * 100}%`, background: failed ? 'var(--tblr-danger)' : job.phase === 'done' ? 'var(--tblr-success)' : undefined }} />}
      </div>
      {!ended && <p className="mt-1.5 text-[0.6875rem] text-[var(--tblr-muted)]">Vous pouvez continuer à utiliser l'application.</p>}
    </div>
  );
}

/** Carte flottante d'avancement des diffusions de comptes-rendus, visible sur tous les écrans. */
export function DiffusionProgressCard() {
  const jobs = useDiffusionJobs();
  if (jobs.length === 0) return null;
  return (
    <div className="fixed bottom-24 right-4 z-[70] flex flex-col gap-2">
      {jobs.map(job => <JobCard key={job.id} job={job} />)}
    </div>
  );
}

export default DiffusionProgressCard;
