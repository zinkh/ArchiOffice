import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { IconCheck, IconExternalLink, IconLink, IconPencil, IconX } from '@tabler/icons-react';
import { isPlatformHome } from '../../shared/dceUrl';
import { normalizeWebLink } from '../../shared/webLink';
import { apiFetch } from '../lib/api';

interface Props {
  tenderId: string;
  value?: string | null;
  onSaved: (dceUrl: string | null) => void;
}

/** Bouton « Ouvrir le DCE » d'un appel d'offres, avec saisie de l'adresse quand l'avis ne la donne pas. */
export function TenderDceLink({ tenderId, value, onSaved }: Props) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // L'adresse vient d'un avis tiers : revérifiée ici avant d'en faire un lien.
  const url = normalizeWebLink(value);

  const close = () => { setDraft(null); setError(null); };

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    const next = (draft ?? '').trim();
    if (next && !normalizeWebLink(next)) { setError(t('tender_dce_invalid')); return; }
    setSaving(true);
    setError(null);
    try {
      const saved = await apiFetch<{ dce_url: string | null }>(`/api/tenders/${tenderId}/dce-url`, {
        method: 'PUT', body: JSON.stringify({ dce_url: next || null }),
      });
      onSaved(saved.dce_url);
      setDraft(null);
    } catch (e: any) {
      setError(e?.message || t('tender_dce_save_error'));
    } finally {
      setSaving(false);
    }
  };

  if (draft !== null) {
    return (
      <form onSubmit={save} className="w-full md:w-96 space-y-1">
        <div className="flex items-center gap-2">
          <input
            autoFocus type="text" inputMode="url" className="tblr-input flex-1 min-w-0"
            aria-label={t('tender_dce_address')} placeholder={t('tender_dce_address')}
            value={draft} onChange={e => setDraft(e.target.value)}
          />
          <button type="submit" disabled={saving} className="btn btn-primary" aria-label={t('save')} title={t('save')}><IconCheck size={16} /></button>
          <button type="button" onClick={close} className="btn btn-secondary" aria-label={t('btn_cancel')} title={t('btn_cancel')}><IconX size={16} /></button>
        </div>
        {error && <p role="alert" className="text-xs" style={{ color: 'var(--tblr-danger)' }}>{error}</p>}
      </form>
    );
  }

  if (!url) {
    return (
      <button type="button" onClick={() => setDraft('')} className="btn btn-secondary">
        <IconLink size={16} /> {t('tender_dce_add')}
      </button>
    );
  }

  return (
    <div className="flex items-center gap-2">
      <a href={url} target="_blank" rel="noopener noreferrer" className="btn btn-primary" title={new URL(url).hostname}>
        <IconExternalLink size={16} /> {t(isPlatformHome(url) ? 'tender_dce_open_platform' : 'tender_dce_open')}
      </a>
      <button type="button" onClick={() => setDraft(url)} className="btn btn-secondary" aria-label={t('tender_dce_edit')} title={t('tender_dce_edit')}>
        <IconPencil size={16} />
      </button>
    </div>
  );
}
