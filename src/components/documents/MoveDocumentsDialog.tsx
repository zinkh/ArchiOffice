import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ModalShell } from '../ui/ModalShell';
import { apiFetch } from '../../lib/api';
import { DOCUMENT_PHASES, folderChoices, type DocFolder } from '../../lib/gedFolders';
import { detachedByMove, moveDocuments, type MovableDoc, type MoveResult, type MoveTarget } from '../../lib/gedMove';
import type { Project } from '../../types';

/** Valeur du menu « garder l'affaire / la phase de chaque document », distincte de « À classer » (vide). */
const KEEP = '__keep__';

const projectLabel = (p: Project): string => [(p.project_code || '').trim(), p.name].filter(Boolean).join(' - ');

/**
 * Déplacement de plusieurs documents de la GED vers une affaire, une phase et, au choix, un dossier.
 * Chaque document passe par PUT /api/documents/:id, qui déplace aussi le fichier sur l'espace du cabinet.
 */
export function MoveDocumentsDialog({ docs, projects, folders, onClose, onDone }: {
  docs: MovableDoc[];
  projects: Project[];
  folders: DocFolder[];
  onClose: () => void;
  /** Appelé après chaque passage ; la fenêtre reste ouverte si des documents ont échoué. */
  onDone: (result: MoveResult) => void;
}) {
  const { t } = useTranslation();
  // Une affaire ou une phase commune à toute la sélection n'est pas présumée : le choix reste explicite.
  const [project, setProject] = useState(KEEP);
  const [phase, setPhase] = useState(KEEP);
  const [folder, setFolder] = useState('');
  const [done, setDone] = useState<number | null>(null);
  const [failed, setFailed] = useState<MoveResult['failed']>([]);
  const busy = done !== null;

  const choices = useMemo(() => projects
    .filter(p => !p.archived_at)
    .map(p => ({ id: p.id, label: projectLabel(p) }))
    .sort((a, b) => a.label.localeCompare(b.label, 'fr', { numeric: true })), [projects]);
  const folderOptions = project !== KEEP && phase !== KEEP ? folderChoices(project, phase, folders) : [];

  const target: MoveTarget = {
    ...(project !== KEEP ? { projectId: project } : {}),
    ...(phase !== KEEP ? { phase } : {}),
    ...(project !== KEEP && phase !== KEEP ? { folderId: folder } : {}),
  };
  const detached = detachedByMove(docs, target);
  const nothingChosen = project === KEEP && phase === KEEP;

  const submit = async () => {
    setFailed([]);
    setDone(0);
    const result = await moveDocuments(docs, target,
      (id, body) => apiFetch(`/api/documents/${id}`, { method: 'PUT', body: JSON.stringify(body) }), setDone);
    setDone(null);
    setFailed(result.failed);
    onDone(result);
    if (result.failed.length === 0) onClose();
  };

  const label = 'block text-xs font-medium mb-1';
  const muted = { color: 'var(--tblr-muted)' } as const;
  return (
    <ModalShell
      title={t('ged_move_title')}
      subtitle={t('ged_selection_count', { count: docs.length })}
      size="md"
      busy={busy}
      onClose={onClose}
      bodyClassName="p-4 sm:p-6 space-y-4"
      footer={(
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>{t('ged_move_cancel')}</button>
          <button type="button" className="btn btn-primary" onClick={() => void submit()} disabled={busy || nothingChosen}>
            {busy ? t('ged_move_progress', { done, total: docs.length }) : t('ged_move_confirm')}
          </button>
        </>
      )}
    >
      <label className="block">
        <span className={label} style={muted}>{t('ged_move_project')}</span>
        <select className="tblr-input w-full" value={project} disabled={busy}
          onChange={e => { setProject(e.target.value); setFolder(''); }}>
          <option value={KEEP}>{t('ged_move_keep_project')}</option>
          <option value="">{t('ged_move_unclassified')}</option>
          {choices.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
        </select>
      </label>
      <label className="block">
        <span className={label} style={muted}>{t('ged_move_phase')}</span>
        <select className="tblr-input w-full" value={phase} disabled={busy}
          onChange={e => { setPhase(e.target.value); setFolder(''); }}>
          <option value={KEEP}>{t('ged_move_keep_phase')}</option>
          {DOCUMENT_PHASES.map(p => <option key={p} value={p}>{p}</option>)}
        </select>
      </label>
      {folderOptions.length > 0 && (
        <label className="block">
          <span className={label} style={muted}>{t('ged_move_folder')}</span>
          <select className="tblr-input w-full" value={folder} disabled={busy} onChange={e => setFolder(e.target.value)}>
            <option value="">{t('ged_move_folder_root')}</option>
            {folderOptions.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
          </select>
        </label>
      )}
      {detached.length > 0 && (
        <p role="status" className="text-xs rounded p-3" style={{ background: 'var(--tblr-surface-2)', border: '1px solid var(--tblr-border)' }}>
          {t('ged_move_detach', { count: detached.length })}
        </p>
      )}
      {failed.length > 0 && (
        <div role="alert" className="text-xs space-y-1" style={{ color: 'var(--tblr-danger)' }}>
          <p>{t('ged_move_failed', { count: failed.length })}</p>
          <ul className="list-disc pl-4">{failed.map(f => <li key={f.id}>{f.name} : {f.error}</li>)}</ul>
        </div>
      )}
    </ModalShell>
  );
}
