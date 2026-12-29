import React, { useLayoutEffect, useState } from 'react';
import { navigateTabList } from '../../lib/tabListNavigation';
import { cn } from '../../lib/utils';
import { useHorizontalScrollHints } from '../../hooks/useHorizontalScrollHints';
import type { PillTabItem } from './PillTabs';

const BADGE_TONES = {
  danger: { background: 'var(--tblr-danger-bg)', color: 'var(--tblr-danger-ink)' },
  warning: { background: 'var(--tblr-warning-bg)', color: 'var(--tblr-warning-ink)' },
  success: { background: 'var(--tblr-success-bg)', color: 'var(--tblr-success-ink)' },
  info: { background: 'var(--kb-bleu-bg)', color: 'var(--kb-bleu-fg)' },
  none: { background: 'var(--tblr-surface-2)', color: 'var(--tblr-muted)' },
} as const;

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
 * centre l'onglet actif.
 *
 * Mouvement (inspiré de react-native-underline-tabbar, adapté au web) : un seul
 * soulignement glisse d'un onglet à l'autre en prenant sa largeur, la couleur du
 * libellé passe en fondu et la barre défile en douceur jusqu'à l'onglet choisi.
 * Tout est neutralisé quand l'utilisateur réduit les animations.
 */
export function UnderlineTabs({ tabs, activeId, onChange, className, ariaLabel }: UnderlineTabsProps) {
  const scrollRef = useHorizontalScrollHints<HTMLDivElement>('[aria-selected="true"]', activeId, { center: true });
  const indicator = useIndicator(scrollRef, activeId);
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) =>
    navigateTabList(e, tabs.map(t => t.id), activeId, onChange);

  return (
    <div
      ref={scrollRef}
      role="tablist"
      aria-label={ariaLabel}
      onKeyDown={onKeyDown}
      className={cn('scroll-fade-x relative flex items-center gap-2 border-b overflow-x-auto max-w-full', className)}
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
              'flex items-center gap-2 px-4 py-2 text-sm font-medium border-b-2 border-transparent whitespace-nowrap shrink-0 transition-colors duration-200 motion-reduce:transition-none',
              !isActive && 'hover:text-[var(--tblr-text)]'
            )}
            style={{ color: isActive ? 'var(--tblr-primary)' : 'var(--tblr-muted)' }}
          >
            {Icon && <Icon size={16} aria-hidden />}
            {tab.label}
            {tab.badge && (
              <span
                className="px-1.5 py-0.5 rounded text-[0.6875rem] font-semibold"
                style={BADGE_TONES[tab.badgeTone ?? 'none']}
              >
                {tab.badge}
              </span>
            )}
          </button>
        );
      })}
      {indicator && (
        <span
          aria-hidden
          className={cn(
            'pointer-events-none absolute bottom-0 left-0 h-0.5 rounded-sm motion-reduce:transition-none',
            indicator.animate && 'transition-[transform,width] duration-200 ease-out'
          )}
          style={{
            background: 'var(--tblr-primary)',
            width: indicator.width,
            transform: `translateX(${indicator.left}px)`,
          }}
        />
      )}
    </div>
  );
}

interface IndicatorBox { left: number; width: number; animate: boolean }

/**
 * Position du soulignement sous l'onglet actif, relue quand l'onglet change ou
 * que la barre change de taille (police chargée, fenêtre redimensionnée). La
 * première position est posée sans transition, pour ne pas glisser depuis 0.
 */
function useIndicator(ref: React.RefObject<HTMLDivElement | null>, activeId: string): IndicatorBox | null {
  const [box, setBox] = useState<IndicatorBox | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const active = el.querySelector<HTMLElement>('[aria-selected="true"]');
      if (!active) { setBox(null); return; }
      const next = { left: active.offsetLeft, width: active.offsetWidth };
      setBox(prev =>
        prev && prev.left === next.left && prev.width === next.width
          ? prev
          : { ...next, animate: prev !== null });
    };
    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    el.querySelectorAll('[role="tab"]').forEach(tab => ro?.observe(tab));
    return () => ro?.disconnect();
  }, [ref, activeId]);

  return box;
}
