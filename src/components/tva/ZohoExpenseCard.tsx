// Connexion et synchronisation de Zoho Expense, source de la TVA déductible.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { IconPlugConnected, IconRefresh } from '@tabler/icons-react';
import { deconnecterZohoExpense, synchroniserZohoExpense, urlConnexionZohoExpense, type VueTva } from '../../lib/tvaApi';

export function ZohoExpenseCard({ zoho, admin, onChange, onMessage }: { zoho: VueTva['zoho']; admin: boolean; onChange: () => void; onMessage: (m: string) => void }) {
  const { t } = useTranslation();
  const [enCours, setEnCours] = useState(false);
  const lancer = async (action: () => Promise<void>) => {
    setEnCours(true);
    try { await action(); } catch (e: any) { onMessage(e?.message || t('tva_echec')); } finally { setEnCours(false); }
  };
  const synchroniser = () => lancer(async () => {
    const b = await synchroniserZohoExpense();
    onMessage([t('tva_zoho_bilan', { ...b }), b.sans_tva ? t('tva_zoho_sans_tva', { n: b.sans_tva }) : '', b.a_relire ? t('tva_zoho_relire', { n: b.a_relire }) : ''].filter(Boolean).join(' '));
    onChange();
  });
  return (
    <section className="card flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0">
        <h2 className="subheader">{t('tva_zoho_titre')}</h2>
        <p className="text-sm" style={{ color: 'var(--tblr-muted)' }}>
          {!zoho.connecte ? t('tva_zoho_non_connecte') : zoho.synced_at ? t('tva_zoho_derniere', { date: new Date(zoho.synced_at).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) }) : t('tva_zoho_connecte')}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        {zoho.connecte && <button type="button" className="btn btn-secondary" disabled={enCours} onClick={synchroniser}><IconRefresh size={16} className={enCours ? 'animate-spin' : ''} /> {t('tva_zoho_synchroniser')}</button>}
        {admin && (zoho.connecte
          ? <button type="button" className="btn btn-ghost" disabled={enCours} onClick={() => lancer(async () => { await deconnecterZohoExpense(); onChange(); })}>{t('tva_zoho_deconnecter')}</button>
          : <button type="button" className="btn btn-secondary" disabled={enCours} onClick={() => lancer(async () => { window.location.href = (await urlConnexionZohoExpense()).url; })}><IconPlugConnected size={16} /> {t('tva_zoho_connecter')}</button>)}
      </div>
    </section>
  );
}
