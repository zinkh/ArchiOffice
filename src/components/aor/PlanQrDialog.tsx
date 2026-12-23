// QR code d'un plan : copie PDF timbrée ou étiquette à coller. Le lien est créé à la première génération.
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { IconDownload, IconExternalLink, IconLinkOff, IconLoader2 } from '@tabler/icons-react';
import { ModalShell } from '../ui/ModalShell';
import { useConfirmDialog } from '../ui/ConfirmDialog';
import { apiFetch } from '../../lib/api';
import { downloadBlob, requestPanelPdf } from '../../lib/panneaux';

type Mode = 'plan' | 'etiquette';
const COINS = [['bas-gauche', 'bl'], ['bas-droite', 'br'], ['haut-gauche', 'tl'], ['haut-droite', 'tr']] as const;
const TAILLES_MM = [20, 25, 35];

export function PlanQrDialog({ plan, onClose }: { plan: { id: string; name: string; index?: string | null }; onClose: () => void }) {
  const { t } = useTranslation();
  const { confirm, dialog } = useConfirmDialog();
  const [mode, setMode] = useState<Mode>('plan');
  const [coin, setCoin] = useState<string>('bas-gauche');
  const [taille, setTaille] = useState(25);
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const route = `/api/plans/${encodeURIComponent(plan.id)}/qr`;

  useEffect(() => {
    let vivant = true;
    apiFetch<{ url: string | null }>(route)
      .then(r => { if (vivant) setUrl(r.url); })
      .catch((e: any) => { if (vivant) setError(e?.message || t('plan_qr_failed')); });
    return () => { vivant = false; };
  }, [route, t]);

  const executer = async (action: () => Promise<void>) => {
    setBusy(true); setError(null);
    try { await action(); } catch (e: any) { setError(e?.message || t('plan_qr_failed')); } finally { setBusy(false); }
  };
  const generer = () => executer(async () => {
    const { blob, filename } = await requestPanelPdf(`${route}/pdf`, { mode, coin, taille }, 'plan-QR.pdf');
    downloadBlob(blob, filename);
    setUrl((await apiFetch<{ url: string | null }>(route)).url);
  });
  const desactiver = async () => {
    if (!(await confirm({ title: t('plan_qr_revoke'), message: t('plan_qr_revoke_confirm'), confirmLabel: t('plan_qr_revoke'), cancelLabel: t('btn_cancel'), tone: 'danger' }))) return;
    await executer(async () => { await apiFetch(route, { method: 'DELETE' }); setUrl(null); });
  };

  return (
    <>
      <ModalShell
        title={t('plan_qr_title')}
        subtitle={t('plan_qr_subtitle', { name: plan.name, index: plan.index || 'A' })}
        busy={busy}
        onClose={onClose}
        footer={(
          <>
            <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>{t('btn_cancel')}</button>
            <button type="button" className="btn btn-primary disabled:opacity-60" onClick={() => void generer()} disabled={busy}>
              {busy ? <IconLoader2 size={18} className="animate-spin" aria-hidden="true" /> : <IconDownload size={18} aria-hidden="true" />}
              {t('plan_qr_generate')}
            </button>
          </>
        )}
      >
        <div className="p-4 space-y-4 text-sm">
          {error && <p role="alert" className="p-3 rounded-lg bg-red-50 text-red-700 dark:bg-red-900/20 dark:text-red-300">{error}</p>}
          <p>{t('plan_qr_intro')}</p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="text-xs font-medium flex flex-col gap-1">{t('plan_qr_mode')}
              <select className="tblr-input" value={mode} onChange={e => setMode(e.target.value as Mode)}>
                <option value="plan">{t('plan_qr_mode_plan')}</option>
                <option value="etiquette">{t('plan_qr_mode_label')}</option>
              </select>
            </label>
            {mode === 'plan' && (
              <label className="text-xs font-medium flex flex-col gap-1">{t('plan_qr_corner')}
                <select className="tblr-input" value={coin} onChange={e => setCoin(e.target.value)}>
                  {COINS.map(([valeur, cle]) => <option key={valeur} value={valeur}>{t(`plan_qr_corner_${cle}`)}</option>)}
                </select>
              </label>
            )}
            <label className="text-xs font-medium flex flex-col gap-1">{t('plan_qr_size')}
              <select className="tblr-input" value={taille} onChange={e => setTaille(Number(e.target.value))}>
                {TAILLES_MM.map(mm => <option key={mm} value={mm}>{mm} mm</option>)}
              </select>
            </label>
          </div>
          <p className="text-xs text-[var(--tblr-muted)]">{t('plan_qr_hint_index')}</p>
          <p className="text-xs text-[var(--tblr-muted)]">{t('plan_qr_public_notice')}</p>
          {url && (
            <div className="flex flex-wrap gap-2">
              <a href={url} target="_blank" rel="noopener noreferrer" className="btn btn-secondary"><IconExternalLink size={16} aria-hidden="true" />{t('plan_qr_open')}</a>
              <button type="button" className="btn btn-secondary" onClick={() => void desactiver()} disabled={busy}><IconLinkOff size={16} aria-hidden="true" />{t('plan_qr_revoke')}</button>
            </div>
          )}
        </div>
      </ModalShell>
      {dialog}
    </>
  );
}
