import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { IconCheck, IconPlus, IconSearch } from '@tabler/icons-react';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import { apiFetch } from '../../lib/api';
import { cn } from '../../lib/utils';
import type { InspirationBoard, InspirationItem } from '../../types';
import { InspirationMedia } from './InspirationMedia';
import type { CatalogueProject } from './useInspirationCatalogue';

const ROW = 'press flex min-h-11 w-full items-center gap-2.5 rounded px-2 py-1 text-left text-sm font-medium text-[var(--tblr-text)] hover:bg-[var(--tblr-surface-2)]';

function CheckMark({ checked }: { checked: boolean }) {
  return (
    <span
      aria-hidden
      className="flex h-[1.125rem] w-[1.125rem] shrink-0 items-center justify-center rounded border"
      style={{
        borderColor: checked ? 'var(--tblr-primary)' : 'var(--tblr-muted)',
        background: checked ? 'var(--tblr-primary)' : 'transparent',
        color: 'var(--tblr-on-primary)',
      }}
    >
      {checked && <IconCheck size={13} stroke={3} />}
    </span>
  );
}

interface BoardChecklistProps {
  boards: InspirationBoard[];
  itemsByBoard: Map<string, InspirationItem[]>;
  selected: ReadonlySet<string>;
  onToggle: (board: InspirationBoard) => void;
  onCreate: () => void;
}

/** Planches de l'affaire à cocher : une référence peut être sur plusieurs planches. */
export function BoardChecklist({ boards, itemsByBoard, selected, onToggle, onCreate }: BoardChecklistProps) {
  const { t } = useTranslation();
  return (
    <>
      {boards.map(board => {
        const checked = selected.has(board.id);
        const cover = itemsByBoard.get(board.id)?.find(item => item.file_url || item.local_preview_url);
        return (
          <button key={board.id} type="button" role="checkbox" aria-checked={checked} onClick={() => onToggle(board)} className={ROW}>
            <span className="h-8 w-8 shrink-0 overflow-hidden rounded bg-[var(--tblr-border)]" aria-hidden>
              {cover && <InspirationMedia item={cover} className="h-full w-full object-cover" />}
            </span>
            <span className="min-w-0 flex-1 truncate">{board.title}</span>
            <CheckMark checked={checked} />
          </button>
        );
      })}
      <button type="button" onClick={onCreate} className="btn btn-ghost min-h-11 w-full justify-start px-2 text-[var(--tblr-primary)]">
        <IconPlus size={16} aria-hidden /> {t('inspiration_create_board')}
      </button>
    </>
  );
}

const MAX_PROJECTS = 30;

interface ProjectChecklistProps {
  /** Affaires qui ont déjà cette image : cochées, sans action possible d'ici. */
  owners: ReadonlySet<string>;
  onPick: (project: CatalogueProject) => void;
}

/** Affaires du cabinet, avec recherche, pour y reprendre une référence du catalogue. */
export function ProjectChecklist({ owners, onPick }: ProjectChecklistProps) {
  const { t } = useTranslation();
  const [projects, setProjects] = useState<CatalogueProject[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState('');

  useEffect(() => {
    let cancelled = false;
    apiFetch<CatalogueProject[]>('/api/projects')
      .then(list => { if (!cancelled) setProjects(list.map(({ id, name, project_code }) => ({ id, name, project_code }))); })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, []);

  const shown = useMemo(() => {
    const wanted = query.trim().toLowerCase();
    return (projects ?? [])
      .filter(p => !wanted || `${p.project_code ?? ''} ${p.name}`.toLowerCase().includes(wanted))
      .slice(0, MAX_PROJECTS);
  }, [projects, query]);

  return (
    <>
      <label className="relative mb-1 block">
        <IconSearch size={15} aria-hidden className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--tblr-muted)]" />
        <input
          type="search"
          value={query}
          onChange={e => setQuery(e.target.value)}
          placeholder={t('inspiration_search_project')}
          aria-label={t('inspiration_search_project')}
          className="tblr-input w-full"
          style={{ paddingLeft: '2rem' }}
        />
      </label>
      {!projects && <p role="status" className="px-2 py-3 text-xs text-[var(--tblr-muted)]">{t(failed ? 'inspiration_projects_failed' : 'loading')}</p>}
      {projects && !shown.length && <p className="px-2 py-3 text-xs text-[var(--tblr-muted)]">{t('inspiration_no_project')}</p>}
      {shown.map(project => {
        const owned = owners.has(project.id);
        return (
          <button key={project.id} type="button" disabled={owned} onClick={() => onPick(project)} className={ROW}>
            <span className="min-w-0 flex-1 truncate">{[project.project_code, project.name].filter(Boolean).join(' · ')}</span>
            {owned && <CheckMark checked />}
          </button>
        );
      })}
    </>
  );
}

interface PickerPopoverProps {
  title: string;
  alignRight: boolean;
  onClose: () => void;
  /** Bouton qui ouvre la liste : l'appui dessus la referme lui-même. */
  triggerRef: RefObject<HTMLButtonElement | null>;
  children: ReactNode;
}

export function PickerPopover({ title, alignRight, onClose, triggerRef, children }: PickerPopoverProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEscapeKey(true, () => {
    onClose();
    triggerRef.current?.focus({ preventScroll: true });
  });

  useEffect(() => {
    panelRef.current?.querySelector<HTMLElement>('input, button')?.focus({ preventScroll: true });
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!panelRef.current?.contains(target) && !triggerRef.current?.contains(target)) onCloseRef.current();
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [triggerRef]);

  return (
    <div
      ref={panelRef}
      role="group"
      aria-label={title}
      className={cn('absolute top-[3.25rem] z-20 w-64 rounded-lg p-2', alignRight ? 'right-2.5' : 'left-2.5')}
      style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', boxShadow: '0 4px 16px rgba(0,0,0,.12)' }}
    >
      <p className="px-2 pb-1.5 pt-1 text-[0.6875rem] font-semibold uppercase tracking-wider text-[var(--tblr-muted)]">{title}</p>
      <div className="max-h-72 overflow-y-auto overscroll-contain">{children}</div>
    </div>
  );
}
