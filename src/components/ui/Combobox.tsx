import { useEffect, useId, useRef, useState, type FocusEvent, type KeyboardEvent, type ReactNode } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { cn } from '../../lib/utils';
import { PopoverPanel } from './PopoverPanel';

export interface ComboboxOption {
  id: string;
  content: ReactNode;
  onSelect: () => void;
  /** Action (« Créer un contact ») et non résultat : jamais choisie par Entrée sans l'avoir désignée. */
  isAction?: boolean;
}

interface ComboboxProps {
  /** Texte affiché dans le champ. */
  text: string;
  onTextChange: (text: string) => void;
  options: ComboboxOption[];
  /** Id de l'option déjà retenue, annoncée comme sélectionnée. */
  selectedId?: string;
  /** Le focus quitte le champ et ses boutons : l'appelant remet le texte de la valeur retenue. */
  onLeave?: () => void;
  emptyText: string;
  placeholder?: string;
  inputClassName?: string;
  className?: string;
  /** Icône et boutons posés sur le champ. */
  children?: ReactNode;
}

/**
 * Champ de recherche avec liste (motif ARIA « combobox ») : le focus reste dans
 * le champ, flèches, Entrée et Échap pilotent la liste. Au clic ou à la frappe
 * la liste s'ouvre ; un simple passage au clavier, ou le focus rendu par une
 * fenêtre qui se ferme, ne l'ouvre pas.
 */
export function Combobox({
  text, onTextChange, options, selectedId, onLeave, emptyText, placeholder, inputClassName, className, children,
}: ComboboxProps) {
  const listId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [typed, setTyped] = useState(false);

  const firstResult = options.find(o => !o.isAction)?.id;
  const active = options.find(o => o.id === activeId) ?? (typed ? options.find(o => o.id === firstResult) : undefined);
  const activeIndex = active ? options.indexOf(active) : -1;
  const optionId = (index: number) => `${listId}-${index}`;

  useEffect(() => {
    if (open && activeIndex >= 0) listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [open, activeIndex]);

  const show = () => { setActiveId(null); setTyped(false); setOpen(true); };
  const hide = () => { setOpen(false); setActiveId(null); setTyped(false); };
  const choose = (option: ComboboxOption) => { hide(); option.onSelect(); };

  const move = (step: 1 | -1) => {
    if (!open) { show(); return; }
    if (!options.length) return;
    const from = activeIndex < 0 && step < 0 ? 0 : activeIndex;
    setActiveId(options[(from + step + options.length) % options.length].id);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
    else if (e.key === 'Enter' && open && (active || typed)) {
      // Une recherche en cours ne doit pas envoyer le formulaire.
      e.preventDefault();
      if (active) choose(active);
    }
  };

  const onBlur = (e: FocusEvent<HTMLDivElement>) => {
    hide();
    if (!rootRef.current?.contains(e.relatedTarget)) onLeave?.();
  };

  return (
    <Popover.Root open={open} onOpenChange={next => { if (!next) hide(); }}>
      <Popover.Anchor asChild>
        <div ref={rootRef} className={cn('relative', className)} onBlur={onBlur}>
          <input
            type="text"
            role="combobox"
            aria-expanded={open}
            aria-controls={open ? listId : undefined}
            aria-autocomplete="list"
            aria-activedescendant={open && activeIndex >= 0 ? optionId(activeIndex) : undefined}
            autoComplete="off"
            className={inputClassName}
            value={text}
            placeholder={placeholder}
            onClick={() => { if (!open) show(); }}
            onChange={e => { onTextChange(e.target.value); setActiveId(null); setTyped(e.target.value.trim() !== ''); setOpen(true); }}
            onKeyDown={onKeyDown}
          />
          {children}
        </div>
      </Popover.Anchor>
      <PopoverPanel
        role={undefined}
        onOpenAutoFocus={e => e.preventDefault()}
        onCloseAutoFocus={e => e.preventDefault()}
        onInteractOutside={e => { if (rootRef.current?.contains(e.target as Node)) e.preventDefault(); }}
        // Le champ garde le focus : la liste ne se referme pas avant le clic.
        onMouseDown={e => e.preventDefault()}
      >
        <div ref={listRef} id={listId} role="listbox" aria-label={placeholder} className="min-h-0 overflow-y-auto overscroll-contain py-1">
          {options.map((option, index) => (
            <div
              key={option.id}
              id={optionId(index)}
              role="option"
              aria-selected={option.id === selectedId}
              data-active={index === activeIndex}
              onMouseMove={() => { if (index !== activeIndex) setActiveId(option.id); }}
              onClick={() => choose(option)}
              className={cn(
                'flex min-h-9 cursor-pointer items-center gap-2 px-3 py-1.5 text-sm pointer-coarse:min-h-11',
                option.isAction && 'border-b border-[var(--tblr-border)] font-semibold text-[var(--tblr-primary)]',
                index === activeIndex && 'bg-[var(--tblr-surface-2)]',
              )}
            >
              {option.content}
            </div>
          ))}
        </div>
        {!firstResult && <p role="status" className="px-3 py-3 text-center text-xs" style={{ color: 'var(--tblr-muted)' }}>{emptyText}</p>}
      </PopoverPanel>
    </Popover.Root>
  );
}
