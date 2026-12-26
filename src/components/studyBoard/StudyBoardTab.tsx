// Onglet « Tableau d'étude » d'une affaire : liste des tableaux et éditeur du tableau ouvert.
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { IconLoader2, IconPencil, IconPlus, IconTrash } from '@tabler/icons-react';
import { apiFetch } from '../../lib/api';
import { useConfirmDialog } from '../ui/ConfirmDialog';
import { StudyBoardEditor } from './StudyBoardEditor';

interface BoardSummary { id: string; title: string; updated_at: string }

interface Props { projectId: string; projectName?: string; projectCode?: string }

export function StudyBoardTab({ projectId, projectName, projectCode }: Props) {
  const { t } = useTranslation();
  const { confirm, dialog } = useConfirmDialog();
  const [status, setStatus] = useState<'loading' | 'ready' | 'error' | 'unavailable'>('loading');
  const [boards, setBoards] = useState<BoardSummary[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const base = `/api/projects/${encodeURIComponent(projectId)}/study-boards`;

  const reload = useCallback(async () => {
    setStatus('loading');
    try {
      const data = await apiFetch<{ available: boolean; boards: BoardSummary[] }>(base);
      setBoards(data.boards);
      setOpenId(current => (data.boards.some(b => b.id === current) ? current : data.boards[0]?.id ?? null));
      setStatus(data.available ? 'ready' : 'unavailable');
    } catch {
      setStatus('error');
    }
  }, [base]);
  useEffect(() => { void reload(); }, [reload]);

  const attempt = async (action: () => Promise<void>) => {
    setError(null);
    try { await action(); } catch (e) { setError((e as Error).message || t('studyboard_action_failed')); }
  };

  const create = () => attempt(async () => {
    const board = await apiFetch<BoardSummary>(base, {
      method: 'POST', body: JSON.stringify({ title: t('studyboard_default_title', { n: boards.length + 1 }) }),
    });
    setBoards(list => [...list, board]);
    setOpenId(board.id);
  });

  const rename = (id: string, title: string) => attempt(async () => {
    setRenaming(null);
    if (!title.trim()) return;
    const board = await apiFetch<BoardSummary>(`/api/study-boards/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify({ title }) });
    setBoards(list => list.map(b => (b.id === id ? { ...b, title: board.title } : b)));
  });

  const remove = async (board: BoardSummary) => {
    const ok = await confirm({
      title: t('studyboard_delete_title'), message: t('studyboard_delete_message', { title: board.title }),
      confirmLabel: t('studyboard_delete'), cancelLabel: t('studyboard_cancel'), tone: 'danger',
    });
    if (!ok) return;
    await attempt(async () => {
      await apiFetch(`/api/study-boards/${encodeURIComponent(board.id)}`, { method: 'DELETE' });
      const rest = boards.filter(b => b.id !== board.id);
      setBoards(rest);
      if (openId === board.id) setOpenId(rest[0]?.id ?? null);
    });
  };

  if (status === 'loading') {
    return <div className="flex justify-center p-10"><IconLoader2 className="animate-spin" aria-label={t('studyboard_loading')} /></div>;
  }
  if (status === 'error') {
    return (
      <div role="alert" className="card p-4 space-y-2">
        <p className="text-sm">{t('studyboard_load_failed')}</p>
        <button type="button" className="btn btn-secondary text-xs" onClick={() => void reload()}>{t('studyboard_retry')}</button>
      </div>
    );
  }
  if (status === 'unavailable') return <p className="card p-4 text-sm">{t('studyboard_unavailable')}</p>;

  const open = boards.find(b => b.id === openId) ?? null;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {boards.map(b => renaming === b.id ? (
          <input
            key={b.id} autoFocus defaultValue={b.title} maxLength={200} className="tblr-input text-xs" aria-label={t('studyboard_rename')} style={{ width: '14rem' }}
            onBlur={e => void rename(b.id, e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter') e.currentTarget.blur();
              // Échap annule : la valeur d'origine est remise avant la fermeture, qui déclenche onBlur.
              if (e.key === 'Escape') { e.currentTarget.value = b.title; e.currentTarget.blur(); }
            }}
          />
        ) : (
          <button key={b.id} type="button" className={`btn text-xs ${b.id === openId ? 'btn-primary' : 'btn-secondary'}`} aria-pressed={b.id === openId} onClick={() => setOpenId(b.id)}>
            {b.title}
          </button>
        ))}
        <button type="button" className="btn btn-ghost text-xs" onClick={() => void create()}><IconPlus size={15} /> {t('studyboard_new')}</button>
        {open && (
          <span className="ml-auto flex gap-1">
            <button type="button" className="btn btn-ghost" aria-label={t('studyboard_rename')} title={t('studyboard_rename')} onClick={() => setRenaming(open.id)}><IconPencil size={16} /></button>
            <button type="button" className="btn btn-ghost" aria-label={t('studyboard_delete')} title={t('studyboard_delete')} onClick={() => void remove(open)}><IconTrash size={16} /></button>
          </span>
        )}
      </div>
      {error && <p role="alert" className="text-xs" style={{ color: 'var(--tblr-danger)' }}>{error}</p>}
      {open
        ? <StudyBoardEditor key={`${open.id}:${version}`} onReload={() => setVersion(v => v + 1)} projectId={projectId} projectName={projectName} projectCode={projectCode} boardId={open.id} boardTitle={open.title} />
        : <p className="card p-6 text-sm text-[var(--tblr-muted)]">{t('studyboard_empty_list')}</p>}
      {dialog}
    </div>
  );
}
