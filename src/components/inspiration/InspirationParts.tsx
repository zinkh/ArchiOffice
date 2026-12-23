// Éléments communs à la vue d'une affaire et au catalogue du cabinet.
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { IconAlertTriangle, IconLayoutGrid, IconLoader2, IconPhoto, IconPlus, IconSearch } from '@tabler/icons-react';
import type { InspirationBoard, InspirationItem } from '../../types';
import { InspirationMedia } from './InspirationMedia';

export function SearchField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const { t } = useTranslation();
  return (
    <label className="relative order-last w-full sm:order-none sm:w-64">
      <IconSearch size={16} aria-hidden className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--tblr-muted)]" />
      <input type="search" value={value} onChange={e => onChange(e.target.value)} placeholder={t('inspiration_search')}
        aria-label={t('inspiration_search')} className="tblr-input min-h-9 w-full" style={{ paddingLeft: '2.125rem' }} />
    </label>
  );
}

export function FilterChips({ label, options, active, onChange }: {
  label: string; options: { id: string; label: string }[]; active: string; onChange: (id: string) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex max-w-full gap-1.5 overflow-x-auto py-0.5">
      {options.map(option => {
        const on = option.id === active;
        return (
          <button key={option.id} type="button" aria-pressed={on} onClick={() => onChange(option.id)}
            className="press min-h-8 shrink-0 whitespace-nowrap rounded-full border px-3 text-[0.8125rem] font-semibold first-letter:uppercase pointer-coarse:min-h-11"
            style={{
              background: on ? 'var(--tblr-text)' : 'var(--tblr-surface)',
              color: on ? 'var(--tblr-surface)' : 'var(--tblr-text)',
              borderColor: on ? 'var(--tblr-text)' : 'var(--tblr-border)',
            }}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

export function LoadingState() {
  const { t } = useTranslation();
  return (
    <div role="status" className="flex min-h-[24rem] items-center justify-center gap-2 text-sm text-[var(--tblr-muted)]">
      <IconLoader2 size={18} className="animate-spin" aria-hidden /> {t('loading')}
    </div>
  );
}

export function LoadError({ message, onRetry }: { message: string | null; onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <div role="alert" className="flex min-h-[24rem] flex-col items-center justify-center gap-3 p-6 text-center text-sm text-[var(--tblr-text)]">
      <IconAlertTriangle size={28} aria-hidden className="text-[var(--tblr-danger)]" />
      <p>{message}</p>
      <button type="button" onClick={onRetry} className="btn btn-secondary">{t('inspiration_retry')}</button>
    </div>
  );
}

export function ErrorBanner({ message, onClose }: { message: string | null; onClose: () => void }) {
  const { t } = useTranslation();
  if (!message) return null;
  return (
    <div role="alert" className="mb-4 flex items-center justify-between gap-3 rounded-lg border px-4 py-2 text-sm" style={{ borderColor: 'var(--tblr-danger)', color: 'var(--tblr-danger)', background: 'var(--tblr-surface)' }}>
      <span>{message}</span>
      <button type="button" onClick={onClose} className="btn btn-ghost shrink-0">{t('inspiration_dismiss')}</button>
    </div>
  );
}

export function EmptyState({ title, hint, children }: { title: string; hint?: string; children?: ReactNode }) {
  return (
    <div className="flex min-h-64 flex-col items-center justify-center gap-2 p-6 text-center text-[var(--tblr-muted)]">
      <IconPhoto size={36} stroke={1.4} aria-hidden />
      <p className="text-sm font-semibold text-[var(--tblr-text)]">{title}</p>
      {hint && <p className="max-w-md text-xs">{hint}</p>}
      {children && <div className="mt-2">{children}</div>}
    </div>
  );
}

export function BusyBadge({ busy }: { busy: boolean }) {
  const { t } = useTranslation();
  if (!busy) return null;
  return (
    <div role="status" className="fixed bottom-5 left-1/2 z-40 flex -translate-x-1/2 items-center gap-2 rounded-full px-3 py-2 text-xs font-semibold" style={{ background: 'var(--tblr-surface)', color: 'var(--tblr-text)', border: '1px solid var(--tblr-border)', boxShadow: '0 4px 16px rgba(0,0,0,.12)' }}>
      <IconLoader2 size={15} className="animate-spin" aria-hidden /> {t('inspiration_saving')}
    </div>
  );
}

/** Voile affiché pendant qu'un fichier image survole la page. */
export function DropHint({ visible }: { visible: boolean }) {
  const { t } = useTranslation();
  if (!visible) return null;
  return (
    <div className="pointer-events-none absolute inset-2 z-30 flex items-start justify-center rounded-lg border-2 border-dashed pt-24" style={{ borderColor: 'var(--tblr-primary)', background: 'color-mix(in srgb, var(--tblr-primary-lt) 80%, transparent)' }}>
      <span className="rounded-lg px-4 py-2 text-sm font-semibold" style={{ background: 'var(--tblr-surface)', color: 'var(--tblr-text)' }}>{t('inspiration_drop')}</span>
    </div>
  );
}

const COVER_SLOTS = [0, 1, 2];

export function BoardGrid({ boards, itemsByBoard, onOpen, onCreate }: {
  boards: InspirationBoard[]; itemsByBoard: Map<string, InspirationItem[]>; onOpen: (board: InspirationBoard) => void; onCreate: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="grid gap-x-4 gap-y-6" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 15rem), 1fr))' }}>
      {boards.map(board => {
        const items = itemsByBoard.get(board.id) ?? [];
        return (
          <button key={board.id} type="button" onClick={() => onOpen(board)} className="press text-left">
            <span aria-hidden className="inspiration-image grid aspect-[3/2] grid-cols-[2fr_1fr] grid-rows-2 gap-0.5">
              {items.length === 0
                ? <span className="col-span-2 row-span-2 flex items-center justify-center text-[var(--tblr-muted)]"><IconLayoutGrid size={28} stroke={1.4} /></span>
                : COVER_SLOTS.map(slot => (
                  <span key={slot} className={slot === 0 ? 'row-span-2 min-h-0 overflow-hidden' : 'min-h-0 overflow-hidden bg-[var(--tblr-surface-2)]'}>
                    {items[slot] && <InspirationMedia item={items[slot]} className="h-full w-full object-cover" />}
                  </span>
                ))}
            </span>
            <span className="mt-2.5 block break-words text-base font-bold text-[var(--tblr-text)]">{board.title}</span>
            <span className="mt-0.5 block text-[0.8125rem] text-[var(--tblr-muted)]">{board.phase} · {t('inspiration_board_count', { count: items.length })}</span>
            {board.pendingSync && <span className="block text-xs text-[var(--tblr-warning-ink)]">{t('inspiration_pending_sync')}</span>}
          </button>
        );
      })}
      <button type="button" onClick={onCreate} className="inspiration-image press flex aspect-[3/2] flex-col items-center justify-center gap-2 border border-dashed text-sm font-semibold text-[var(--tblr-muted)] hover:text-[var(--tblr-primary)]" style={{ background: 'transparent', borderColor: 'var(--tblr-muted)' }}>
        <IconPlus size={20} aria-hidden /> {t('inspiration_new_board')}
      </button>
    </div>
  );
}
