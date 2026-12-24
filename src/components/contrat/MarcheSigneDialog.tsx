import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ModalShell } from '../ui/ModalShell';
import { PiecesSigneesImport } from './PiecesSigneesImport';
import type { Project } from '../../types';

/** Depuis Contrats : importer les pièces signées d'un marché public sur l'affaire choisie. */
export function MarcheSigneDialog({ projects, onClose }: { projects: Project[]; onClose: () => void }) {
  const { t } = useTranslation();
  const [projectId, setProjectId] = useState('');
  const [busy, setBusy] = useState(false);
  // Les affaires de maîtres d'ouvrage publics d'abord : ce sont elles que cet import vise.
  const tries = [...projects].sort((a, b) =>
    Number(!!b.is_public_client) - Number(!!a.is_public_client) || (a.name || '').localeCompare(b.name || '', 'fr'));

  return (
    <ModalShell title={t('marche_import_title')} subtitle={t('marche_import_subtitle')} busy={busy} onClose={onClose} size="md"
      footer={<button type="button" className="btn btn-secondary" disabled={busy} onClick={onClose}>{t('modal_close')}</button>}>
      <div className="p-4 sm:p-6 space-y-4">
        <div>
          <label htmlFor="marche-affaire" className="block text-xs font-semibold mb-1" style={{ color: 'var(--tblr-muted)' }}>{t('marche_import_project')}</label>
          <select id="marche-affaire" className="tblr-input w-full" value={projectId} disabled={busy} onChange={e => setProjectId(e.target.value)}>
            <option value="">{t('form_select_placeholder')}</option>
            {tries.map(p => <option key={p.id} value={p.id}>{[p.project_code, p.name].filter(Boolean).join(' · ')}</option>)}
          </select>
        </div>
        {projectId && <PiecesSigneesImport key={projectId} projectId={projectId} onBusyChange={setBusy} />}
      </div>
    </ModalShell>
  );
}
