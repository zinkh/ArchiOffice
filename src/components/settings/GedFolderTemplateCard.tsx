import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { IconLoader2, IconCircleCheck } from '@tabler/icons-react';
import { apiFetch } from '../../lib/api';
import { DOCUMENT_PHASES, FOLDER_MAX_DEPTH } from '../../lib/gedFolders';
import { normalizeFolderTemplate, type GedFolderTemplate } from '../../lib/gedFolderTemplate';

const champ: React.CSSProperties = { background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' };

/** Modèle de dossiers du cabinet : un chemin par ligne, par phase. Appliqué à la demande depuis la GED d'une affaire. */
export function GedFolderTemplateCard({ value }: { value: unknown }) {
  const { t } = useTranslation();
  const initial = normalizeFolderTemplate(value);
  const [phase, setPhase] = useState<string>('PRO');
  const [template, setTemplate] = useState<GedFolderTemplate>(initial);
  const [text, setText] = useState<string>((initial.PRO ?? []).join('\n'));
  const [etat, setEtat] = useState<{ saving: boolean; error: string | null; success: boolean }>({ saving: false, error: null, success: false });

  const choisir = (next: string) => {
    setTemplate(prev => ({ ...prev, [phase]: text.split('\n').map(l => l.trim()).filter(Boolean) }));
    setPhase(next);
    setText(((template[next] ?? initial[next]) ?? []).join('\n'));
  };

  const enregistrer = async () => {
    setEtat({ saving: true, error: null, success: false });
    try {
      const complet = normalizeFolderTemplate({ ...template, [phase]: text.split('\n').map(l => l.trim()).filter(Boolean) });
      await apiFetch('/api/settings', { method: 'PUT', body: JSON.stringify({ gedFolderTemplate: Object.keys(complet).length ? complet : null }) });
      setTemplate(complet);
      setText((complet[phase] ?? []).join('\n'));
      setEtat({ saving: false, error: null, success: true });
      setTimeout(() => setEtat(prev => ({ ...prev, success: false })), 3000);
    } catch (err: any) {
      setEtat({ saving: false, error: err?.message || (t('gedtpl_save_error') as string), success: false });
    }
  };

  return (
    <div className="rounded-lg p-5 space-y-4" style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', boxShadow: 'var(--tblr-shadow)' }}>
      <div>
        <h2 className="text-sm font-bold uppercase tracking-wider" style={{ color: 'var(--tblr-muted)' }}>{t('gedtpl_title')}</h2>
        <p className="text-xs mt-1" style={{ color: 'var(--tblr-muted)' }}>
          {t('gedtpl_help', { depth: FOLDER_MAX_DEPTH })}
        </p>
      </div>
      <div className="grid gap-3 max-w-xl">
        <label className="block text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--tblr-muted)' }}>{t('gedtpl_phase')}
          <select className="mt-1 p-2 rounded text-sm w-full normal-case font-normal" style={champ} value={phase} onChange={e => choisir(e.target.value)}>
            {DOCUMENT_PHASES.map(p => <option key={p} value={p}>{p}</option>)}
          </select>
        </label>
        <label className="block text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--tblr-muted)' }}>{t('gedtpl_folders_of', { phase })}
          <textarea className="mt-1 p-2 rounded text-sm w-full normal-case font-normal" style={champ} rows={6} value={text}
            placeholder={t('gedtpl_placeholder') as string} onChange={e => setText(e.target.value)} />
        </label>
      </div>
      <div className="flex items-center gap-3">
        <button type="button" className="btn btn-primary inline-flex items-center gap-2" disabled={etat.saving} onClick={() => void enregistrer()}>
          {etat.saving && <IconLoader2 size={16} className="animate-spin" aria-hidden="true" />}{t('gedtpl_save')}
        </button>
        {etat.success && <span className="text-xs inline-flex items-center gap-1" style={{ color: 'var(--tblr-success)' }}><IconCircleCheck size={14} aria-hidden="true" />{t('gedtpl_saved')}</span>}
        {etat.error && <span className="text-xs" role="alert" style={{ color: 'var(--tblr-danger)' }}>{etat.error}</span>}
      </div>
    </div>
  );
}
