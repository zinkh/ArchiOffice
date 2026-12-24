import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ModalShell } from '../ui/ModalShell';
import { PiecesSigneesImport } from '../contrat/PiecesSigneesImport';
import type { Proposal, TypeMoa } from '../../types';

const TYPES: TypeMoa[] = ['prive', 'copropriete', 'public'];

/** Avant l'acceptation, quand la proposition ne dit pas si le maître d'ouvrage est public. */
export function TypeMoaDialog({ proposal, onConfirm, onClose }: {
  proposal: Proposal;
  onConfirm: (type: TypeMoa) => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [type, setType] = useState<TypeMoa>('prive');
  const [busy, setBusy] = useState(false);
  const confirmer = async () => {
    setBusy(true);
    try { await onConfirm(type); } finally { setBusy(false); }
  };
  return (
    <ModalShell title={t('prop_accept_title')} subtitle={proposal.title} size="md" busy={busy} onClose={onClose}
      footer={<>
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={onClose}>{t('btn_cancel')}</button>
        <button type="button" className="btn btn-primary" disabled={busy} onClick={confirmer}>{t('prop_accept_submit')}</button>
      </>}>
      <div className="p-4 sm:p-6">
      <fieldset className="space-y-2" disabled={busy}>
        <legend className="text-sm font-semibold mb-2" style={{ color: 'var(--tblr-text)' }}>{t('prop_accept_question')}</legend>
        {TYPES.map(id => (
          <label key={id} className="flex items-start gap-3 p-3 rounded-lg cursor-pointer"
            style={{ border: `1px solid ${type === id ? 'var(--tblr-primary)' : 'var(--tblr-border)'}`, background: type === id ? 'var(--tblr-primary-lt)' : 'var(--tblr-surface)' }}>
            <input type="radio" name="type-moa" className="mt-0.5" checked={type === id} onChange={() => setType(id)} />
            <span>
              <span className="block text-sm font-medium" style={{ color: 'var(--tblr-text)' }}>{t(`type_moa_${id}`)}</span>
              <span className="block text-xs mt-0.5" style={{ color: 'var(--tblr-muted)' }}>{t(id === 'public' ? 'prop_accept_public_hint' : 'prop_accept_private_hint')}</span>
            </span>
          </label>
        ))}
      </fieldset>
      </div>
    </ModalShell>
  );
}

/** Après l'acceptation d'un marché public : importer les pièces signées, ou créer un contrat si le cabinet le demande. */
export function MarchePublicDialog({ proposal, projectId, proposerContrat, onCreerContrat, onClose }: {
  proposal: Proposal;
  projectId: string;
  /** Réglage du cabinet : faux, seul l'import des pièces est proposé. */
  proposerContrat: boolean;
  onCreerContrat: () => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [importees, setImportees] = useState(0);
  const creer = async () => {
    setBusy(true);
    try { await onCreerContrat(); } finally { setBusy(false); }
  };
  return (
    <ModalShell title={t('prop_public_title')} subtitle={proposal.title} busy={busy} onClose={onClose}
      footer={<>
        {proposerContrat && <button type="button" className="btn btn-secondary" disabled={busy} onClick={creer}>{t('prop_public_create')}</button>}
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={onClose}>{t(importees > 0 ? 'prop_public_finish' : 'prop_public_later')}</button>
      </>}>
      <div className="p-4 sm:p-6 space-y-4">
        <p className="text-sm" style={{ color: 'var(--tblr-text)' }}>{t(proposerContrat ? 'prop_public_intro_ask' : 'prop_public_intro')}</p>
        <PiecesSigneesImport projectId={projectId} onBusyChange={setBusy} onImported={n => setImportees(v => v + n)} />
        <p className="text-xs" style={{ color: 'var(--tblr-muted)' }}>{t('prop_public_where')}</p>
      </div>
    </ModalShell>
  );
}
