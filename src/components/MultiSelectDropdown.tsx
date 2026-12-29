import React, { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as Popover from '@radix-ui/react-popover';
import { IconChevronDown, IconSearch } from '@tabler/icons-react';
import { cn } from '../lib/utils';
import { PopoverPanel } from './ui/PopoverPanel';

export interface MultiSelectOption {
  value: string;
  /** Libellé complet, affiché dans la liste déroulante. */
  label: string;
  /** Libellé court pour les pastilles du bouton (repli sur `label`). */
  shortLabel?: string;
}

interface MultiSelectDropdownProps {
  options: MultiSelectOption[];
  selected: string[];
  onChange: (next: string[]) => void;
  /** Texte du bouton quand rien n'est coché. */
  placeholder: string;
  /** Nombre de pastilles montrées sur le bouton avant « +N ». */
  maxChips?: number;
  tone?: 'green' | 'blue';
  /** Champ de recherche dans la liste (utile au-delà d'une dizaine d'options). */
  searchable?: boolean;
  /** Boutons « Tout » / « Aucun » en tête de liste. */
  bulkActions?: boolean;
  /** Nom accessible du bouton. */
  ariaLabel?: string;
  /** Remplace le résumé par pastilles : le bouton n'est alors que ce contenu (ex. une pastille de statut). */
  triggerContent?: React.ReactNode;
  /** Largeur minimale de la liste (px), pour un déclencheur étroit. */
  menuMinWidth?: number;
}

const TONES = {
  green: 'bg-emerald-100 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300',
  blue: 'bg-blue-100 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300',
};

/**
 * Menu déroulant à cases à cocher : le bouton résume la sélection en quelques
 * pastilles puis « +N », la liste complète vit dans un `PopoverPanel` pour ne
 * pas allonger les lignes d'un tableau. Les flèches parcourent les cases.
 */
export function MultiSelectDropdown({
  options, selected, onChange, placeholder, maxChips = 2, tone = 'green',
  searchable = false, bulkActions = false, ariaLabel, triggerContent, menuMinWidth = 260,
}: MultiSelectDropdownProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState('');
  const listRef = useRef<HTMLDivElement>(null);

  const onOpenChange = (next: boolean) => { setOpen(next); if (!next) setFilter(''); };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const boxes = Array.from(listRef.current?.querySelectorAll<HTMLInputElement>('input[type="checkbox"]') ?? []);
    if (!boxes.length) return;
    e.preventDefault();
    const index = boxes.indexOf(document.activeElement as HTMLInputElement);
    const next = e.key === 'ArrowDown' ? index + 1 : index < 0 ? boxes.length - 1 : index - 1;
    boxes[(next + boxes.length) % boxes.length].focus();
  };

  const selectedOptions = useMemo(
    () => options.filter(o => selected.includes(o.value)),
    [options, selected],
  );
  const visible = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return q ? options.filter(o => o.label.toLowerCase().includes(q)) : options;
  }, [options, filter]);

  const toggle = (value: string) =>
    onChange(selected.includes(value) ? selected.filter(v => v !== value) : [...selected, value]);

  const shown = selectedOptions.slice(0, maxChips);
  const hidden = selectedOptions.length - shown.length;

  return (
    <Popover.Root open={open} onOpenChange={onOpenChange}>
      <Popover.Trigger
        type="button"
        aria-label={ariaLabel}
        className={triggerContent
          ? 'text-left outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded-full'
          : 'w-full min-h-[30px] text-left text-xs border border-[var(--tblr-border)] rounded-lg pl-2 pr-1.5 py-1 bg-[var(--tblr-surface)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--tblr-primary)] flex items-center gap-1'}
      >
        {triggerContent ? triggerContent : <>
        <span className="flex flex-wrap gap-1 flex-1 min-w-0">
          {selectedOptions.length === 0 && <span className="text-[var(--tblr-muted)]">{placeholder}</span>}
          {shown.map(o => (
            <span key={o.value} className={cn('px-1.5 py-0.5 rounded-full text-[0.6875rem] font-bold truncate max-w-[9rem]', TONES[tone])}>
              {o.shortLabel || o.label}
            </span>
          ))}
          {hidden > 0 && (
            <span className="px-1.5 py-0.5 rounded-full text-[0.6875rem] font-bold bg-[var(--tblr-surface-2)] text-[var(--tblr-muted)]">+{hidden}</span>
          )}
        </span>
        <IconChevronDown size={13} className={cn('shrink-0 text-[var(--tblr-muted)] transition-transform', open && 'rotate-180')} />
        </>}
      </Popover.Trigger>
      <PopoverPanel minWidth={menuMinWidth} aria-label={ariaLabel || placeholder} onKeyDown={onKeyDown}>
          {(searchable || bulkActions) && (
            <div className="p-1.5 border-b border-[var(--tblr-border)] flex items-center gap-1.5">
              {searchable && (
                <div className="relative flex-1">
                  <IconSearch size={12} className="absolute left-2 top-1/2 -translate-y-1/2 text-[var(--tblr-muted)]" />
                  <input
                    value={filter}
                    onChange={e => setFilter(e.target.value)}
                    placeholder={t('multiselect_search')}
                    aria-label={t('multiselect_search')}
                    className="w-full text-xs border border-[var(--tblr-border)] rounded-md pl-6 pr-2 py-1 bg-[var(--tblr-surface)] outline-none"
                  />
                </div>
              )}
              {bulkActions && (
                <>
                  <button type="button" onClick={() => onChange(options.map(o => o.value))} className="text-[0.6875rem] font-bold text-[var(--tblr-primary)] hover:underline px-1">{t('multiselect_all')}</button>
                  <button type="button" onClick={() => onChange([])} className="text-[0.6875rem] font-bold text-[var(--tblr-muted)] hover:underline px-1">{t('multiselect_none')}</button>
                </>
              )}
            </div>
          )}
          <div ref={listRef} role="group" aria-label={ariaLabel || placeholder} className="min-h-0 overflow-y-auto overscroll-contain p-1.5 flex flex-col gap-0.5">
            {visible.map(o => (
              <label key={o.value} className="flex items-center gap-2 px-2 py-1.5 text-xs rounded-md hover:bg-[var(--tblr-surface-2)] pointer-coarse:min-h-11 cursor-pointer">
                <input type="checkbox" checked={selected.includes(o.value)} onChange={() => toggle(o.value)} className="rounded w-3.5 h-3.5 shrink-0" />
                <span className="min-w-0">{o.label}</span>
              </label>
            ))}
            {visible.length === 0 && (
              <div className="px-2 py-3 text-center text-xs italic text-[var(--tblr-muted)]">{t('multiselect_empty')}</div>
            )}
          </div>
      </PopoverPanel>
    </Popover.Root>
  );
}
