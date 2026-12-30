import React from 'react';
import { navigateTabList } from '../../lib/tabListNavigation';
import { cn } from '../../lib/utils';
import { useHorizontalScrollHints } from '../../hooks/useHorizontalScrollHints';
import type { PillTabItem } from './PillTabs';
import { CountBadge, type CountBadgeData } from './CountBadge';

export interface FolderTabItem extends PillTabItem {
  count?: CountBadgeData;
}

interface FolderTabsProps {
  tabs: FolderTabItem[];
  activeId: string;
  onChange: (id: string) => void;
  className?: string;
  ariaLabel?: string;
  panelId?: string;
}

/**
 * Onglets de classeur : bande en retrait, onglet actif en surface, coins du haut arrondis, sans trait en bas pour se
 * raccorder au contenu (qui doit être en `--tblr-surface`). Même contrat clavier et ARIA que `PillTabs`.
 * Style : `.folder-tabs` et `.folder-tab` dans src/index.css.
 */
export function FolderTabs({ tabs, activeId, onChange, className, ariaLabel, panelId }: FolderTabsProps) {
  // La pastille arrive après le premier rendu et élargit l'onglet : il est alors ramené de nouveau dans le champ.
  const activeCount = tabs.find(tab => tab.id === activeId)?.count?.value ?? 0;
  const scrollRef = useHorizontalScrollHints<HTMLDivElement>('[aria-selected="true"]', `${activeId}:${activeCount}`);
  return (
    <div className={cn('folder-tabs', className)}>
      <div
        ref={scrollRef}
        role="tablist"
        aria-label={ariaLabel}
        onKeyDown={e => navigateTabList(e, tabs.map(t => t.id), activeId, onChange)}
        className="scroll-fade-x flex overflow-x-auto max-w-full px-4"
      >
        {tabs.map(tab => {
          const isActive = tab.id === activeId;
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              aria-controls={panelId}
              tabIndex={isActive ? 0 : -1}
              title={tab.title}
              onClick={() => onChange(tab.id)}
              className={cn('folder-tab', isActive ? 'font-semibold' : 'font-medium')}
            >
              {Icon && <Icon size={16} aria-hidden />}
              {tab.label}
              {tab.hint && <span className="text-[0.6875rem] font-medium" style={{ color: 'var(--tblr-muted)' }}>{tab.hint}</span>}
              {tab.count && <CountBadge {...tab.count} />}
              {tab.badge && (
                <span className="px-1.5 py-0.5 rounded text-[0.6875rem] font-semibold" style={{ background: 'var(--tblr-surface-2)', color: 'var(--tblr-muted)' }}>
                  {tab.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
