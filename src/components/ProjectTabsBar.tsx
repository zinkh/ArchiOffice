import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { IconX } from '@tabler/icons-react';
import { cn } from '../lib/utils';
import { useHorizontalScrollHints } from '../hooks/useHorizontalScrollHints';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { useOpenItems } from '../hooks/useOpenItems';
import { OPEN_ITEM_TONE } from '../lib/openItems';
import { CountBadge } from './ui/CountBadge';
import {
  MAX_OPEN_PROJECT_TABS, closeProjectTab, pathAfterClosing, projectIdFromPath,
  useOpenProjectTabs,
} from '../lib/openProjectTabs';

/**
 * Barre des affaires ouvertes (5 au plus), en onglets de classeur dans l'en-tête de l'application. Réservée au bureau : sur
 * téléphone on suit une seule affaire, `ProjectBreadcrumb` la remplace. Une affaire s'y ajoute dès qu'on ouvre sa
 * fiche (`useTrackOpenProject`) ; l'onglet garde l'adresse complète (`?tab=`), donc on rouvre l'affaire là où on
 * l'avait laissée. Une pastille dit ce qui reste à résoudre selon la phase de l'affaire (`src/lib/openItems.ts`).
 */
export default function ProjectTabsBar() {
  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const tabs = useOpenProjectTabs();
  const activeId = projectIdFromPath(location.pathname);
  // La barre n'est affichée qu'à partir de 768 px : rien à compter sur téléphone.
  const visible = useMediaQuery('(min-width: 768px)');
  const openItems = useOpenItems(tabs.map(tab => tab.id), visible);
  // La pastille élargit l'onglet actif en arrivant : il est alors ramené de nouveau dans le champ.
  const stripRef = useHorizontalScrollHints<HTMLElement>('[data-active]', `${activeId}:${activeId ? openItems[activeId]?.count ?? 0 : 0}`);

  if (tabs.length === 0) return null;

  const close = (id: string) => {
    const target = id === activeId ? pathAfterClosing(tabs, id) : null;
    closeProjectTab(id);
    if (target) navigate(target);
  };

  return (
    <nav
      ref={stripRef}
      aria-label="Affaires ouvertes"
      className="flex items-stretch overflow-x-auto scroll-fade-x min-w-0 flex-1 pt-2 px-2 -ml-2"
    >
      {tabs.map(tab => {
        const active = tab.id === activeId;
        const open = openItems[tab.id];
        return (
          <div key={tab.id} data-active={active || undefined} className={cn('folder-tab', active ? 'font-semibold' : 'font-medium')}>
            <button
              type="button"
              aria-current={active ? 'page' : undefined}
              title={[tab.code, tab.name].filter(Boolean).join(' ')}
              onClick={() => { if (!active) navigate(tab.path); }}
              className="self-stretch flex items-center gap-2 min-w-0 text-left rounded outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--tblr-primary)]"
            >
              {tab.code && <span className="font-mono text-[0.6875rem] shrink-0" style={{ color: 'var(--tblr-muted)' }}>{tab.code}</span>}
              <span className="truncate">{tab.name}</span>
              {/* Rien à résoudre : pas de pastille, plutôt qu'un zéro coloré. */}
              {open && open.count > 0 && (
                <CountBadge value={open.count} label={t(`project_tab_open_${open.type}`, { count: open.count })} tone={OPEN_ITEM_TONE[open.type]} />
              )}
            </button>
            <button
              type="button"
              aria-label={`Fermer l'onglet ${tab.name}`}
              onClick={() => close(tab.id)}
              className="p-1 rounded hover:bg-[var(--tblr-surface-2)] shrink-0"
            >
              <IconX size={13} style={{ color: 'var(--tblr-muted)' }} />
            </button>
          </div>
        );
      })}
      <span className="self-center shrink-0 pl-3 text-[0.6875rem]" style={{ color: 'var(--tblr-muted)' }} aria-hidden="true">
        {tabs.length}/{MAX_OPEN_PROJECT_TABS}
      </span>
    </nav>
  );
}
