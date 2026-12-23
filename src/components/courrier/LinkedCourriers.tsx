import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { IconArrowDownLeft, IconArrowUpRight, IconPlus } from '@tabler/icons-react';
import { useCourriers } from '../../hooks/useCourriers';
import { jourIso, referenceCourrier } from '../../lib/courriers';
import { ErrorState } from '../DataState';
import { EtatCourrierBadge, formatJour } from './EtatCourrierBadge';

/** Courriers rattachés à une affaire. Un clic ouvre la fiche. */
export default function LinkedCourriers({ projectId }: { projectId: string }) {
  const { t, i18n } = useTranslation();
  const { courriers, loading, loadFailed, reload } = useCourriers(projectId);
  const today = jourIso();
  const nouveau = (sens: 'entrant' | 'sortant') => `/courrier/nouveau?sens=${sens}&project=${encodeURIComponent(projectId)}`;

  return (
    <section aria-labelledby="linked-courriers-title">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <h4 id="linked-courriers-title" className="text-[0.6875rem] font-bold uppercase tracking-wider" style={{ color: 'var(--tblr-muted)' }}>
          {t('courrier_linked_title')}{courriers.length > 0 ? ` (${courriers.length})` : ''}
        </h4>
        <span className="flex gap-2">
          {(['entrant', 'sortant'] as const).map(sens => (
            <Link key={sens} to={nouveau(sens)} className="flex items-center gap-1 text-[0.6875rem] font-semibold px-2 py-1 rounded-lg border transition-colors hover:bg-[var(--tblr-surface-2)]"
              style={{ borderColor: 'var(--tblr-border)', color: 'var(--tblr-text)' }}>
              <IconPlus size={13} /> {t(`courrier_new_${sens}`)}
            </Link>
          ))}
        </span>
      </div>
      {loadFailed && <ErrorState compact message={t('courrier_load_error') as string} onRetry={reload} />}
      {!loading && !loadFailed && courriers.length === 0 && <p className="text-xs italic py-2" style={{ color: 'var(--tblr-muted)' }}>{t('courrier_linked_empty')}</p>}
      <ul className="space-y-1.5">
        {courriers.map(c => {
          const Icone = c.sens === 'sortant' ? IconArrowUpRight : IconArrowDownLeft;
          return (
            <li key={c.id}>
              <Link to={`/courrier/${c.id}`} className="flex items-center gap-3 px-3 py-2 rounded-lg border transition-colors hover:bg-[var(--tblr-surface-2)]" style={{ borderColor: 'var(--tblr-border)', color: 'var(--tblr-text)' }}>
                <Icone size={16} className="shrink-0" style={{ color: 'var(--tblr-muted)' }} aria-label={t(`courrier_sens_${c.sens}`) as string} />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium truncate">{c.objet}</span>
                  <span className="block text-[0.6875rem] truncate" style={{ color: 'var(--tblr-muted)' }}>
                    {[referenceCourrier(c), formatJour(c.date_courrier, i18n.language), c.correspondant_societe || c.correspondant_nom].filter(Boolean).join(' · ')}
                  </span>
                </span>
                <EtatCourrierBadge courrier={c} today={today} avecDate={false} />
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
