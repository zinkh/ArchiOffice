// Inspirations et planches d'une affaire : bibliothèque en maçonnerie, planches, et propositions d'images venant
// des autres affaires du cabinet. Le catalogue complet est la page /inspirations (src/pages/InspirationCatalogue.tsx).
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { AnimatePresence } from 'motion/react';
import { IconArrowLeft, IconFileTypePdf, IconLoader2 } from '@tabler/icons-react';
import { useImageDrop } from '../../hooks/useImageDrop';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { useToastWithUndo } from '../../hooks/useToastWithUndo';
import { exportInspirationBoardToPDF } from '../../lib/inspirationExport';
import { matchesSearch } from '../../lib/inspirationMasonry';
import { originOf, rankProposals, similarImages } from '../../lib/inspirationProposals';
import { fetchAgencySettings } from '../../lib/pdfLetterhead';
import type { InspirationBoard, InspirationItem, InspirationPhase } from '../../types';
import { BottomSheet } from '../ui/BottomSheet';
import { PillTabs } from '../ui/PillTabs';
import { Toast } from '../ui/Toast';
import { InspirationDetail, INSPIRATION_PHASES } from '../inspiration/InspirationDetail';
import { AddMenu, BoardDialog, LinkDialog } from '../inspiration/InspirationDialogs';
import { InspirationMasonry } from '../inspiration/InspirationMasonry';
import {
  BoardGrid, BusyBadge, DropHint, EmptyState, ErrorBanner, FilterChips, LoadError, LoadingState, SearchField,
} from '../inspiration/InspirationParts';
import { BoardChecklist } from '../inspiration/InspirationPicker';
import type { PinActions } from '../inspiration/InspirationPin';
import { useInspirationCatalogue } from '../inspiration/useInspirationCatalogue';
import { useInspirationNavigation } from '../inspiration/useInspirationNavigation';
import { useInspirations } from '../inspiration/useInspirations';

const BOARD_FORMATS: InspirationBoard['format'][] = ['A4P', 'A4L', 'A3P', 'A3L', '16:9'];
const BOARD_LAYOUTS: InspirationBoard['layout'][] = ['grid', 'mosaic', 'materials'];
const ALL = 'ALL';
const UNDO_DELAY_MS = 6000;
const NO_BOARD: ReadonlySet<string> = new Set();

type Tab = 'library' | 'boards' | 'proposals';
/** Fenêtre ouverte ; `forItem` : la référence à enregistrer dans la planche qu'on crée. */
type Dialog = { kind: 'link' } | { kind: 'board'; forItem: InspirationItem | null } | null;

export function InspirationBoards({ projectId, projectName, projectCode }: { projectId: string; projectName?: string; projectCode?: string }) {
  const { t } = useTranslation();
  const data = useInspirations(projectId);
  const catalogue = useInspirationCatalogue();
  const { rootRef, view, previous, open, back } = useInspirationNavigation();
  const { toast, showToast, clearToast } = useToastWithUndo();
  const touch = useMediaQuery('(hover: none)');
  const [tab, setTab] = useState<Tab>('library');
  const [phase, setPhase] = useState(ALL);
  const [query, setQuery] = useState('');
  const [dialog, setDialog] = useState<Dialog>(null);
  const [pickerItem, setPickerItem] = useState<InspirationItem | null>(null);
  const [lastBoardId, setLastBoardId] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  // Images reprises depuis l'ouverture de l'onglet : elles restent en place parmi les propositions.
  const [taken, setTaken] = useState<ReadonlySet<string>>(new Set());

  const { boards, items, itemsByBoard, boardIdsByItem } = data;
  const board = view.kind === 'board' ? boards.find(b => b.id === view.id) ?? null : null;
  const target = board ?? boards.find(b => b.id === lastBoardId) ?? boards[0] ?? null;

  const ownByOrigin = useMemo(() => new Map(items.map(item => [originOf(item), item])), [items]);
  /** La référence de l'affaire qui correspond à une image du catalogue, si elle y a déjà été reprise. */
  const ownOf = (item: InspirationItem) => ownByOrigin.get(originOf(item)) ?? null;
  const boardsOf = (item: InspirationItem) => boardIdsByItem.get(ownOf(item)?.id ?? '') ?? NO_BOARD;

  const elsewhere = useMemo(() => catalogue.items.filter(item => item.project_id !== projectId), [catalogue.items, projectId]);
  const proposals = useMemo(
    () => rankProposals(items.filter(item => !taken.has(originOf(item))), elsewhere),
    [items, elsewhere, taken],
  );
  const phaseOk = (value: string) => phase === ALL || value === phase;
  const visible = (list: InspirationItem[]) => list.filter(item => phaseOk(item.phase) && matchesSearch(item, query));

  const projectLabelOf = (item: InspirationItem) => {
    if (!item.project_id) return t('inspiration_no_project_label');
    if (item.project_id === projectId) return projectName || t('inspiration_this_project');
    return catalogue.projectById.get(item.project_id)?.name ?? t('inspiration_other_project');
  };

  const toggle = async (targetBoard: InspirationBoard, item: InspirationItem) => {
    setLastBoardId(targetBoard.id);
    const own = ownOf(item);
    if (!own) { await take(item, targetBoard); return; }
    if (boardIdsByItem.get(own.id)?.has(targetBoard.id)) {
      const rank = await data.removeFromBoard(targetBoard.id, own.id);
      if (rank === null) return;
      notify(t('inspiration_removed_toast', { board: targetBoard.title }), () => void data.addToBoard(targetBoard.id, own.id, rank));
    } else if (await data.addToBoard(targetBoard.id, own.id)) {
      notify(t('inspiration_saved_toast', { board: targetBoard.title }), () => void data.removeFromBoard(targetBoard.id, own.id));
    }
  };

  const take = async (item: InspirationItem, targetBoard: InspirationBoard | null) => {
    const copy = await data.copyFromCatalogue(item, targetBoard);
    if (!copy) return;
    setTaken(prev => new Set([...prev, originOf(copy)]));
    notify(
      targetBoard ? t('inspiration_saved_toast', { board: targetBoard.title }) : t('inspiration_taken_toast'),
      () => void data.deleteItem(copy),
    );
  };

  const notify = (message: string, undo: () => void) => showToast(message, 'success', {
    duration: UNDO_DELAY_MS,
    action: { label: t('inspiration_undo'), onClick: () => { clearToast(); undo(); } },
  });

  const openDialog = (next: Dialog) => { data.setError(null); setPickerItem(null); setDialog(next); };
  const createFor = (item: InspirationItem) => openDialog({ kind: 'board', forItem: item });

  const submitBoard = async (title: string, boardPhase: InspirationPhase) => {
    const forItem = dialog?.kind === 'board' ? dialog.forItem : null;
    const created = await data.createBoard(title, boardPhase);
    if (!created) return;
    setDialog(null);
    setLastBoardId(created.id);
    if (forItem) await toggle(created, forItem);
    else { setTab('boards'); open({ kind: 'board', id: created.id }); }
  };

  const newItemPhase = (): InspirationPhase => board?.phase ?? (phase === ALL ? 'ESQ' : phase as InspirationPhase);
  const addFiles = (files: File[]) => {
    if (tab === 'proposals') setTab('library');
    void data.addFiles(files, newItemPhase(), board?.id ?? null);
  };
  const submitLink = async (url: string) => { if (await data.addUrl(url, newItemPhase(), board?.id ?? null)) setDialog(null); };
  const { isOver, dropProps } = useImageDrop(addFiles, data.status === 'ready' && view.kind !== 'item' && !dialog);

  const exportPdf = async () => {
    if (!board || exporting) return;
    setExporting(true);
    try {
      const settings = await fetchAgencySettings();
      await exportInspirationBoardToPDF(board, itemsByBoard.get(board.id) ?? [], { name: projectName || '', project_code: projectCode }, settings);
    } catch (err) {
      data.setError((err instanceof Error && err.message) || t('inspiration_export_failed'));
    } finally {
      setExporting(false);
    }
  };

  if (data.status === 'loading') return <LoadingState />;
  if (data.status === 'error') return <LoadError message={data.error} onRetry={() => void data.reload()} />;

  const checklist = (item: InspirationItem) => (
    <BoardChecklist
      boards={boards} itemsByBoard={itemsByBoard} selected={boardsOf(item)}
      onToggle={b => void toggle(b, item)} onCreate={() => createFor(item)}
    />
  );

  const common = {
    touch,
    openPickerId: pickerItem?.id ?? null,
    onPicker: setPickerItem,
    onOpen: (item: InspirationItem) => { setPickerItem(null); open({ kind: 'item', id: item.id }); },
    trigger: target && { label: target.title, describedAs: t('inspiration_choose_board', { board: target.title }) },
    pickerTitle: t('inspiration_save_in'),
    renderPicker: checklist,
  };
  const ownActions: PinActions = {
    ...common,
    isKept: item => boardsOf(item).size > 0,
    metaOf: item => {
      const count = boardsOf(item).size;
      return `${item.phase} · ${count ? t('inspiration_on_boards', { count }) : t('inspiration_on_no_board')}`;
    },
    primary: item => {
      if (!target) return { label: t('inspiration_save'), done: false, onClick: () => createFor(item) };
      const done = boardsOf(item).has(target.id);
      const label = !done ? 'inspiration_save' : board ? 'inspiration_remove' : 'inspiration_saved';
      return { label: t(label), done, onClick: () => void toggle(target, item) };
    },
  };
  const proposalActions: PinActions = {
    ...common,
    isKept: item => !!ownOf(item),
    metaOf: item => `${projectLabelOf(item)} · ${ownOf(item) ? t('inspiration_taken') : item.category}`,
    primary: item => {
      const done = target ? boardsOf(item).has(target.id) : !!ownOf(item);
      return {
        label: t(done ? 'inspiration_saved' : 'inspiration_save'), done,
        onClick: () => { if (target) void toggle(target, item); else if (!done) void take(item, null); },
      };
    },
  };

  const addMenu = <AddMenu busy={data.busy} onFiles={addFiles} onLink={() => openDialog({ kind: 'link' })} />;

  const renderItem = (item: InspirationItem) => {
    const own = item.project_id === projectId;
    const similar = similarImages(item, elsewhere.filter(other => !ownOf(other) || taken.has(originOf(other))));
    const others = items.filter(other => other.id !== item.id);
    const backKey = previous.kind === 'board' ? 'inspiration_back_board' : previous.kind === 'item' ? 'inspiration_back_item'
      : tab === 'proposals' ? 'inspiration_back_proposals' : 'inspiration_back_library';
    return (
      <>
        <InspirationDetail
          key={item.id}
          item={item} projectLabel={projectLabelOf(item)} backLabel={t(backKey)} onBack={back} busy={data.busy}
          categories={categoriesOf([...items, ...catalogue.items])}
          onUpdate={own ? patch => data.updateItem(item, patch) : undefined}
          onDelete={own ? async () => { if (await data.deleteItem(item)) back(); } : undefined}
          pickerTitle={t('inspiration_save_in_boards')} picker={checklist(item)}
        />
        {similar.length > 0 && (
          <section className="mb-8">
            <h3 className="mb-4 text-base font-bold text-[var(--tblr-text)]">{t('inspiration_similar')}</h3>
            <InspirationMasonry items={similar} actions={proposalActions} />
          </section>
        )}
        {others.length > 0 && (
          <section>
            <h3 className="mb-4 text-base font-bold text-[var(--tblr-text)]">{t('inspiration_others')}</h3>
            <InspirationMasonry items={others} actions={ownActions} />
          </section>
        )}
      </>
    );
  };

  const renderBoard = (current: InspirationBoard) => {
    const onBoard = itemsByBoard.get(current.id) ?? [];
    const remaining = items.filter(item => !boardIdsByItem.get(item.id)?.has(current.id));
    return (
      <>
        <button type="button" onClick={back} className="btn btn-ghost -ml-3 mb-2 min-h-11"><IconArrowLeft size={18} aria-hidden /> {t('inspiration_back')}</button>
        <div className="mb-5 flex flex-wrap items-end gap-x-4 gap-y-3">
          <div className="min-w-0 flex-[1_1_16rem]">
            <h2 className="break-words text-2xl font-bold leading-tight text-[var(--tblr-text)]">{current.title}</h2>
            <p className="mt-1 text-sm text-[var(--tblr-muted)]">{current.phase} · {t('inspiration_board_count', { count: onBoard.length })}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select value={current.format} aria-label={t('inspiration_format')} className="tblr-input min-h-9" style={{ width: 'auto' }}
              onChange={e => void data.updateBoard(current, { format: e.target.value as InspirationBoard['format'] })}>
              {BOARD_FORMATS.map(value => <option key={value} value={value}>{value}</option>)}
            </select>
            <select value={current.layout} aria-label={t('inspiration_layout')} title={t('inspiration_layout_hint')} className="tblr-input min-h-9" style={{ width: 'auto' }}
              onChange={e => void data.updateBoard(current, { layout: e.target.value as InspirationBoard['layout'] })}>
              {BOARD_LAYOUTS.map(value => <option key={value} value={value}>{t('inspiration_layout_' + value)}</option>)}
            </select>
            <button type="button" onClick={() => void exportPdf()} disabled={exporting || !onBoard.length} className="btn btn-secondary min-h-9">
              {exporting ? <IconLoader2 size={16} className="animate-spin" aria-hidden /> : <IconFileTypePdf size={16} aria-hidden />}
              {t(exporting ? 'inspiration_exporting' : 'inspiration_export_pdf')}
            </button>
            {addMenu}
          </div>
        </div>
        {onBoard.length
          ? <InspirationMasonry items={onBoard} actions={ownActions} />
          : <EmptyState title={t('inspiration_board_empty')} hint={t('inspiration_board_empty_hint')} />}
        {remaining.length > 0 && (
          <section className="mt-8 border-t border-[var(--tblr-border)] pt-6">
            <h3 className="mb-4 text-base font-bold text-[var(--tblr-text)]">{t('inspiration_add_from_library')}</h3>
            <InspirationMasonry items={remaining} actions={ownActions} />
          </section>
        )}
      </>
    );
  };

  const renderProposals = () => {
    if (catalogue.status === 'loading') return <LoadingState />;
    if (catalogue.status === 'error') return <LoadError message={catalogue.error} onRetry={() => void catalogue.reload()} />;
    const shown = visible(proposals);
    return (
      <>
        <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2">
          <p className="m-0 flex-[1_1_20rem] text-sm text-[var(--tblr-muted)]">{t('inspiration_proposals_hint')}</p>
          <Link to="/inspirations" className="btn btn-secondary">{t('inspiration_see_catalogue')}</Link>
        </div>
        {shown.length
          ? <InspirationMasonry items={shown} actions={proposalActions} />
          : <EmptyState title={t(proposals.length ? 'inspiration_no_match' : 'inspiration_proposals_empty')} hint={proposals.length ? undefined : t('inspiration_proposals_empty_hint')} />}
      </>
    );
  };

  const renderHome = () => {
    const shown = visible(items);
    const tabs = [
      { id: 'library', label: t('inspiration_library'), hint: String(items.length) },
      { id: 'boards', label: t('inspiration_boards_tab'), hint: String(boards.length) },
      { id: 'proposals', label: t('inspiration_proposals'), hint: catalogue.status === 'ready' ? String(proposals.length) : undefined },
    ];
    const phases = [{ id: ALL, label: t('inspiration_all') }, ...INSPIRATION_PHASES.map(id => ({ id: id as string, label: id as string }))];
    return (
      <>
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <h2 className="m-0 min-w-0 flex-[1_1_10rem] text-xl font-bold text-[var(--tblr-text)]">{t('inspiration_title')}</h2>
          {tab !== 'boards' && <SearchField value={query} onChange={setQuery} />}
          {addMenu}
        </div>
        <div className="mb-5 flex flex-wrap items-center gap-x-5 gap-y-3">
          <PillTabs tabs={tabs} activeId={tab} onChange={id => { setPickerItem(null); setTab(id as Tab); }} ariaLabel={t('inspiration_title')} />
          <FilterChips label={t('inspiration_phase_filter')} options={phases} active={phase} onChange={setPhase} />
        </div>
        {tab === 'library' && (shown.length
          ? <InspirationMasonry items={shown} actions={ownActions} />
          : <EmptyState title={t(items.length ? 'inspiration_no_match' : 'inspiration_library_empty')} hint={items.length ? undefined : t('inspiration_library_empty_hint')} />)}
        {tab === 'boards' && (
          <BoardGrid
            boards={boards.filter(b => phaseOk(b.phase))} itemsByBoard={itemsByBoard}
            onOpen={b => { setLastBoardId(b.id); open({ kind: 'board', id: b.id }); }} onCreate={() => openDialog({ kind: 'board', forItem: null })}
          />
        )}
        {tab === 'proposals' && renderProposals()}
      </>
    );
  };

  const opened = view.kind === 'item' ? items.find(i => i.id === view.id) ?? catalogue.items.find(i => i.id === view.id) : undefined;

  return (
    <div ref={rootRef} {...dropProps} className="relative min-h-full scroll-mt-4 p-3 sm:p-6" style={{ background: 'var(--tblr-bg)' }}>
      <DropHint visible={isOver} />
      {!dialog && <ErrorBanner message={data.error} onClose={() => data.setError(null)} />}
      {opened ? renderItem(opened) : board ? renderBoard(board) : renderHome()}

      <BottomSheet open={touch && !!pickerItem} onClose={() => setPickerItem(null)} title={t('inspiration_save_in')}>
        {pickerItem && checklist(pickerItem)}
      </BottomSheet>
      <AnimatePresence>
        {dialog?.kind === 'link' && <LinkDialog key="link" busy={data.busy} error={data.error} onClose={() => setDialog(null)} onSubmit={url => void submitLink(url)} />}
        {dialog?.kind === 'board' && <BoardDialog key="board" busy={data.busy} error={data.error} onClose={() => setDialog(null)} onSubmit={(title, p) => void submitBoard(title, p)} />}
      </AnimatePresence>
      <BusyBadge busy={data.busy} />
      <Toast toast={toast} />
    </div>
  );
}

function categoriesOf(items: InspirationItem[]): string[] {
  return [...new Set(items.map(item => item.category?.trim()).filter((c): c is string => !!c))].sort((a, b) => a.localeCompare(b));
}

export default InspirationBoards;
