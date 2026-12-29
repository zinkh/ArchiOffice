import { Link, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { IconChevronRight } from '@tabler/icons-react';
import { projectIdFromPath, useOpenProjectTabs } from '../lib/openProjectTabs';
import { projectSectionLabel } from '../lib/projectTabs';

const CRUMB = 'min-h-11 flex items-center gap-1.5 rounded outline-none focus-visible:ring-2 focus-visible:ring-[var(--tblr-primary)]';

/**
 * Fil d'Ariane d'une fiche affaire, sur téléphone : « Projets › 2419 SELIA › Chantier · DET ». Collé sous l'en-tête
 * pour rester lisible au défilement. De vrais liens, et non des boutons : `useUnsavedChangesGuard` les intercepte
 * quand une saisie n'a pas pu être enregistrée. Le nom de l'affaire cède sa largeur, la section reste entière.
 */
export function ProjectBreadcrumb() {
  const { t } = useTranslation();
  const { pathname, search } = useLocation();
  const tabs = useOpenProjectTabs();
  const projectId = projectIdFromPath(pathname);
  if (!projectId) return null;

  const project = tabs.find(tab => tab.id === projectId);
  const section = projectSectionLabel(new URLSearchParams(search).get('tab'), key => t(key));
  const separator = <IconChevronRight size={14} aria-hidden className="shrink-0" />;

  return (
    <nav
      aria-label={t('project_breadcrumb_label')}
      className="md:hidden sticky z-30 px-4 border-b text-[0.8125rem]"
      style={{
        top: 'calc(var(--tblr-navbar-h) + env(safe-area-inset-top, 0px))',
        background: 'var(--tblr-surface)',
        borderColor: 'var(--tblr-border)',
        color: 'var(--tblr-muted)',
      }}
    >
      <ol className="flex items-center gap-1">
        <li className="shrink-0">
          <Link to="/projects" className={CRUMB}>{t('projects')}</Link>
        </li>
        {project && (
          <li className="flex items-center gap-1 min-w-0">
            {separator}
            <Link
              to={`/projects/${encodeURIComponent(projectId)}`}
              title={[project.code, project.name].filter(Boolean).join(' ')}
              className={`${CRUMB} min-w-0`}
            >
              {project.code && <span className="font-mono text-[0.6875rem] shrink-0">{project.code}</span>}
              <span className="truncate font-medium" style={{ color: 'var(--tblr-text)' }}>{project.name}</span>
            </Link>
          </li>
        )}
        <li className="flex items-center gap-1 shrink-0 max-w-[55%]">
          {separator}
          <span aria-current="page" className="truncate font-semibold" style={{ color: 'var(--tblr-text)' }}>{section}</span>
        </li>
      </ol>
    </nav>
  );
}
