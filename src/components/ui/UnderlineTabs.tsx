import React from 'react';
import { navigateTabList } from '../../lib/tabListNavigation';
import { cn } from '../../lib/utils';
import { useHorizontalScrollHints } from '../../hooks/useHorizontalScrollHints';
import type { PillTabItem } from './PillTabs';

interface UnderlineTabsProps {
  tabs: PillTabItem[];
  activeId: string;
  onChange: (id: string) => void;
  className?: string;
  /** Nom de la barre d'onglets, annoncé par un lecteur d'écran. */
  ariaLabel?: string;
}

/**
 * Onglets à soulignement (DESIGN.md, « Underline Tabs ») : navigation de
 * premier niveau d'une page, posée sur un trait inférieur. Sur un écran étroit
 * la barre défile au doigt, estompe le bord qui cache encore des onglets et
 * ramène l'onglet actif dans la partie visible.
 */
export function UnderlineTabs({ tabs, activeId, onChange, className, ariaLabel }: UnderlineTabsProps) {
  const scrollRef = useHorizontalScrollHints<HTMLDivElement>('[aria-selected="true"]', activeId);
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) =>
    navigateTabList(e, tabs.map(t => t.id), activeId, onChange);

  return (
    <div
      ref={scrollRef}
      role="tablist"
      aria-label={ariaLabel}
      onKeyDown={onKeyDown}
      className={cn('scroll-fade-x flex items-center gap-2 border-b overflow-x-auto max-w-full', className)}
      style={{ borderColor: 'var(--tblr-border)' }}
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
            tabIndex={isActive ? 0 : -1}
            title={tab.title}
            onClick={() => onChange(tab.id)}
            className={cn(
              'flex items-center gap-2 px-4 py-2 text-sm font-medium -mb-px border-b-2 whitespace-nowrap shrink-0 transition-colors',
              !isActive && 'hover:text-[var(--tblr-text)]'
            )}
            style={{
              borderColor: isActive ? 'var(--tblr-primary)' : 'transparent',
              color: isActive ? 'var(--tblr-primary)' : 'var(--tblr-muted)',
            }}
          >
            {Icon && <Icon size={16} aria-hidden />}
            {tab.label}
            {tab.badge && (
              <span
                className="px-1.5 py-0.5 rounded text-[0.6875rem] font-semibold"
                style={{ background: 'var(--tblr-surface-2)', color: 'var(--tblr-muted)' }}
              >
                {tab.badge}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
