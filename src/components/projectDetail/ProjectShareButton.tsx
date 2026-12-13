import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { IconUsersGroup, IconX } from '@tabler/icons-react';
import ProjectSharesPanel from '../ProjectSharesPanel';
import { useEscapeKey } from '../../hooks/useEscapeKey';

/**
 * Partage de l'affaire avec un confrère : un bouton de l'onglet Infos, à côté de l'archivage. Le panneau n'est plus
 * affiché en permanence (on ne le consulte pas tous les jours) : il s'ouvre dans une fenêtre et ne charge ses données
 * (partages, contacts du cabinet) qu'à ce moment. Réservé aux administrateurs et managers, comme le panneau lui-même.
 */
export function ProjectShareButton({ projectId }: { projectId: string }) {
  const { t } = useTranslation();
  const titleId = useId();
  const [open, setOpen] = useState(false);
  useEscapeKey(open, () => setOpen(false));

  return (
    <>
      <button type="button" onClick={() => setOpen(true)}
        className="w-full flex items-center justify-center gap-2 py-2.5 px-1.5 rounded-lg border transition-colors hover:bg-[var(--tblr-surface-2)]"
        style={{ borderColor: 'var(--tblr-border)' }}
        title={t('share_panel_hint')}>
        <IconUsersGroup size={17} aria-hidden style={{ color: 'var(--tblr-muted)' }} />
        <span className="text-[0.6875rem] font-medium leading-tight" style={{ color: 'var(--tblr-text)' }}>{t('project_share_button')}</span>
      </button>

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onMouseDown={e => { if (e.target === e.currentTarget) setOpen(false); }}>
          <div role="dialog" aria-modal="true" aria-labelledby={titleId}
            className="w-full max-w-lg max-h-[90dvh] overflow-y-auto rounded-xl"
            style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' }}>
            <div className="sticky top-0 z-10 flex items-center justify-between gap-2 px-4 py-3" style={{ background: 'var(--tblr-surface)', borderBottom: '1px solid var(--tblr-border)' }}>
              <h2 id={titleId} className="text-base font-semibold">{t('share_panel_title')}</h2>
              <button type="button" onClick={() => setOpen(false)}
                className="min-h-11 min-w-11 sm:min-h-8 sm:min-w-8 inline-flex items-center justify-center rounded-lg hover:bg-[var(--tblr-surface-2)] outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                style={{ color: 'var(--tblr-muted)' }}
                aria-label={t('project_share_close')} title={t('project_share_close')}>
                <IconX size={18} aria-hidden />
              </button>
            </div>
            <ProjectSharesPanel projectId={projectId} />
          </div>
        </div>
      )}
    </>
  );
}
