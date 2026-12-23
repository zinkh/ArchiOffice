import { useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { IconBookmark, IconBookmarkFilled, IconChevronDown } from '@tabler/icons-react';
import { clampRatio, itemTitle } from '../../lib/inspirationMasonry';
import { cn } from '../../lib/utils';
import type { InspirationItem } from '../../types';
import { PickerPopover } from './InspirationPicker';
import { InspirationMedia } from './InspirationMedia';

/** Ce qu'une grille affiche et permet sur chaque référence : planches d'une affaire, propositions ou catalogue. */
export interface PinActions {
  /** Écran sans survol : un signet toujours visible remplace les boutons posés sur l'image. */
  touch: boolean;
  openPickerId: string | null;
  onPicker: (item: InspirationItem | null) => void;
  onOpen: (item: InspirationItem) => void;
  /** Ligne discrète sous le titre. */
  metaOf: (item: InspirationItem) => string;
  /** Signet plein sur écran tactile. */
  isKept: (item: InspirationItem) => boolean;
  /** Bouton qui ouvre la liste (planche visée, ou « Ajouter à une affaire ») ; absent quand il n'y a rien à choisir. */
  trigger: { label: string; describedAs: string } | null;
  pickerTitle: string;
  renderPicker: (item: InspirationItem) => ReactNode;
  /** Action en un appui ; `done` pour une référence déjà enregistrée. */
  primary: ((item: InspirationItem) => { label: string; done: boolean; onClick: () => void }) | null;
}

interface InspirationPinProps {
  item: InspirationItem;
  ratio: number | undefined;
  lastColumn: boolean;
  actions: PinActions;
  onMeasure: (item: InspirationItem, width: number, height: number) => void;
}

export function InspirationPin({ item, ratio, lastColumn, actions, onMeasure }: InspirationPinProps) {
  const { t } = useTranslation();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const { touch, trigger } = actions;
  const pickerOpen = actions.openPickerId === item.id;
  const title = itemTitle(item, t('inspiration_untitled'));
  const primary = actions.primary?.(item);
  const kept = actions.isKept(item);
  // Visible au survol et au clavier ; reste affiché tant que la liste est ouverte.
  const reveal = pickerOpen ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100';

  return (
    <div className={cn('group relative', pickerOpen && 'z-20')} data-inspiration-id={item.id}>
      <button
        type="button"
        onClick={() => actions.onOpen(item)}
        aria-label={t('inspiration_open_item', { title })}
        className="inspiration-image relative block w-full cursor-zoom-in"
        style={{ aspectRatio: `1 / ${clampRatio(ratio)}` }}
      >
        <InspirationMedia item={item} className="h-full w-full object-cover" onMeasure={(w, h) => onMeasure(item, w, h)} />
        {!touch && <span aria-hidden className={cn('absolute inset-0 bg-black/30 transition-opacity duration-150 motion-reduce:transition-none', reveal)} />}
      </button>

      {!touch && (
        <div className={cn('pointer-events-none absolute inset-x-2.5 top-2.5 flex items-center justify-between gap-1.5 transition-opacity duration-150 motion-reduce:transition-none', reveal)}>
          {trigger && (
            <button
              ref={triggerRef}
              type="button"
              onClick={() => actions.onPicker(pickerOpen ? null : item)}
              aria-expanded={pickerOpen}
              aria-label={trigger.describedAs}
              className="btn pointer-events-auto min-h-9 min-w-0 bg-black/60 px-2.5 text-white hover:bg-black/75"
            >
              <span className="truncate">{trigger.label}</span><IconChevronDown size={14} className="shrink-0" aria-hidden />
            </button>
          )}
          {primary && (
            <button
              type="button"
              onClick={primary.onClick}
              className={cn('btn pointer-events-auto ml-auto min-h-9 shrink-0 px-2.5', primary.done ? 'btn-secondary' : 'btn-primary')}
            >
              {primary.label}
            </button>
          )}
        </div>
      )}

      {!touch && pickerOpen && (
        <PickerPopover title={actions.pickerTitle} alignRight={lastColumn} triggerRef={triggerRef} onClose={() => actions.onPicker(null)}>
          {actions.renderPicker(item)}
        </PickerPopover>
      )}

      <div className="flex items-start gap-1 px-1 pb-1 pt-2">
        <div className="min-w-0 flex-1">
          <p className="line-clamp-2 break-words text-[0.8125rem] font-semibold leading-snug text-[var(--tblr-text)]">{title}</p>
          <p className="mt-0.5 break-words text-xs text-[var(--tblr-muted)]">{actions.metaOf(item)}</p>
          {item.pendingSync && <p className="text-xs text-[var(--tblr-warning-ink)]">{t('inspiration_pending_sync')}</p>}
        </div>
        {touch && (
          <button
            type="button"
            onClick={() => actions.onPicker(item)}
            aria-label={t('inspiration_save_item', { title })}
            className="press -mr-2 -mt-1.5 flex h-11 w-11 shrink-0 items-center justify-center rounded"
            style={{ color: kept ? 'var(--tblr-primary)' : 'var(--tblr-muted)' }}
          >
            {kept ? <IconBookmarkFilled size={20} aria-hidden /> : <IconBookmark size={20} aria-hidden />}
          </button>
        )}
      </div>
    </div>
  );
}
