// Récapitulatif des visas de l'affaire : tous les documents de toutes les entreprises, filtrés par
// lot, entreprise, état et période de réception. Par défaut le dernier indice de chaque document ;
// « Historique » montre tous les indices. Les compteurs par état et les exports suivent les filtres.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { IconFileTypePdf, IconFileSpreadsheet } from '@tabler/icons-react';
import { EtatBadge, EtatSelect, libelleLot } from './visaUi';
import { visaSuiviApi, type FiltresRecapVisa, type RecapVisa } from '../../lib/visaSuiviApi';
import { ETAT_COURTS, ETAT_LIBELLES, TYPE_LIBELLES, VISA_ETATS, dateFr, type VisaEtat } from '../../lib/visaSuivi';
import { exportRecapVisaToExcel, exportRecapVisaToPDF } from '../../lib/visaExport';
import type { AgencySettings } from '../../lib/proposalExport';

interface Props {
  projectId: string;
  projectName: string;
  settings: AgencySettings | null;
  /** Change à chaque écriture sur les fiches : le récapitulatif se relit. */
  version: number;
  notifier: (message: string, type?: 'success' | 'error') => void;
}

export function VisaRecap({ projectId, projectName, settings, version, notifier }: Props) {
  const { t } = useTranslation();
  const [filtres, setFiltres] = useState<FiltresRecapVisa>({});
  const [recap, setRecap] = useState<RecapVisa | null>(null);
  const [chargement, setChargement] = useState(true);

  const charger = useCallback(async () => {
    setChargement(true);
    try { setRecap(await visaSuiviApi.recap(projectId, filtres)); }
    catch (e: any) { notifier(e?.message || t('visasuivi_erreur'), 'error'); }
    finally { setChargement(false); }
  }, [projectId, filtres, notifier, t]);

  useEffect(() => { void charger(); }, [charger, version]);

  const parLot = useMemo(() => new Map((recap?.lots ?? []).map(l => [l.id, l])), [recap]);
  const lignesTriees = useMemo(() => {
    if (!recap) return [];
    return [...recap.lignes].sort((a, b) =>
      (parLot.get(a.lot_id ?? '')?.lot_number ?? '~').localeCompare(parLot.get(b.lot_id ?? '')?.lot_number ?? '~', 'fr', { numeric: true })
      || (a.entreprise_nom ?? '').localeCompare(b.entreprise_nom ?? '', 'fr') || (a.numero_envoi ?? 0) - (b.numero_envoi ?? 0) || a.position - b.position);
  }, [recap, parLot]);

  const descriptionFiltres = (): string[] => {
    if (!recap) return [];
    const out: string[] = [];
    if (filtres.lot_id) out.push(`${t('visasuivi_filtre_lot')} : ${libelleLot(parLot.get(filtres.lot_id), '')}`);
    if (filtres.entreprise_key) out.push(`${t('visasuivi_filtre_entreprise')} : ${recap.entreprises.find(e => e.key === filtres.entreprise_key)?.nom ?? ''}`);
    if (filtres.etat) out.push(`${t('visasuivi_filtre_etat')} : ${ETAT_LIBELLES[filtres.etat as VisaEtat]}`);
    if (filtres.du || filtres.au) out.push(`${t('visasuivi_periode')} : ${dateFr(filtres.du) || '...'} - ${dateFr(filtres.au) || '...'}`);
    out.push(filtres.historique ? t('visasuivi_tous_indices') : t('visasuivi_dernier_indice'));
    return out;
  };

  const exporter = async (format: 'pdf' | 'xlsx') => {
    if (!recap || !settings) return;
    try {
      if (format === 'pdf') await exportRecapVisaToPDF(recap, descriptionFiltres(), settings, projectName);
      else await exportRecapVisaToExcel(recap, descriptionFiltres(), settings, projectName);
    } catch (e: any) { notifier(e?.message || t('visasuivi_erreur'), 'error'); }
  };

  const maj = (patch: Partial<FiltresRecapVisa>) => setFiltres(prev => ({ ...prev, ...patch }));
  const champ = 'tblr-input text-xs';

  return (
    <div>
      <div className="flex flex-wrap items-end gap-3 mb-4">
        <label className="text-xs font-semibold text-[var(--tblr-muted)]">{t('visasuivi_filtre_lot')}
          <select className={`${champ} block mt-1`} value={filtres.lot_id ?? ''} onChange={e => maj({ lot_id: e.target.value || undefined })}>
            <option value="">{t('visasuivi_tous')}</option>
            {recap?.lots.map(l => <option key={l.id} value={l.id}>{libelleLot(l, '')}</option>)}
          </select>
        </label>
        <label className="text-xs font-semibold text-[var(--tblr-muted)]">{t('visasuivi_filtre_entreprise')}
          <select className={`${champ} block mt-1`} value={filtres.entreprise_key ?? ''} onChange={e => maj({ entreprise_key: e.target.value || undefined })}>
            <option value="">{t('visasuivi_toutes')}</option>
            {recap?.entreprises.map(e => <option key={e.key} value={e.key}>{e.nom}</option>)}
          </select>
        </label>
        <label className="text-xs font-semibold text-[var(--tblr-muted)]">{t('visasuivi_filtre_etat')}
          <div className="mt-1"><EtatSelect value={(filtres.etat as VisaEtat) ?? ''} onChange={v => maj({ etat: v || undefined })} label={t('visasuivi_filtre_etat')} vide={t('visasuivi_tous')} /></div>
        </label>
        <label className="text-xs font-semibold text-[var(--tblr-muted)]">{t('visasuivi_du')}
          <input type="date" className={`${champ} block mt-1`} value={filtres.du ?? ''} onChange={e => maj({ du: e.target.value || undefined })} />
        </label>
        <label className="text-xs font-semibold text-[var(--tblr-muted)]">{t('visasuivi_au')}
          <input type="date" className={`${champ} block mt-1`} value={filtres.au ?? ''} onChange={e => maj({ au: e.target.value || undefined })} />
        </label>
        <label className="flex items-center gap-2 text-xs text-[var(--tblr-text)] pb-2">
          <input type="checkbox" checked={!!filtres.historique} onChange={e => maj({ historique: e.target.checked })} />{t('visasuivi_historique')}
        </label>
        <div className="ml-auto flex gap-2">
          <button type="button" className="btn btn-secondary" disabled={!recap || !settings} onClick={() => exporter('pdf')}><IconFileTypePdf size={14} />{t('visasuivi_pdf')}</button>
          <button type="button" className="btn btn-secondary" disabled={!recap || !settings} onClick={() => exporter('xlsx')}><IconFileSpreadsheet size={14} />{t('visasuivi_excel')}</button>
        </div>
      </div>

      {recap && (
        <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 mb-4" role="list" aria-label={t('visasuivi_indicateurs')}>
          <div role="listitem" className="card p-3"><div className="text-[0.6875rem] uppercase text-[var(--tblr-muted)]">{t('visasuivi_total')}</div><div className="text-xl font-bold text-[var(--tblr-text)]">{recap.indicateurs.total}</div></div>
          {VISA_ETATS.map(e => (
            <div role="listitem" key={e} className="card p-3">
              <div className="mb-1"><EtatBadge etat={e} titre={ETAT_LIBELLES[e]} /></div>
              <div className="text-xl font-bold text-[var(--tblr-text)]">{recap.indicateurs[e]}</div>
            </div>
          ))}
        </div>
      )}

      <div className="overflow-x-auto" style={{ border: '1px solid var(--tblr-border)', borderRadius: 8 }} aria-busy={chargement}>
        <table className="tblr-table min-w-[60rem] w-full text-xs">
          <thead>
            <tr>
              <th>{t('visasuivi_filtre_lot')}</th><th>{t('visasuivi_filtre_entreprise')}</th><th>{t('visasuivi_envoi')}</th><th>{t('visasuivi_col_type')}</th>
              <th>{t('visasuivi_col_designation')}</th><th>{t('visasuivi_col_emetteur')}</th><th>{t('visasuivi_col_indice')}</th><th>{t('visasuivi_col_date_recep')}</th>
              <th>{t('visasuivi_col_ex')}</th><th>{t('visasuivi_col_etat')}</th><th>{t('visasuivi_col_obs')}</th>
            </tr>
          </thead>
          <tbody>
            {lignesTriees.length === 0 && <tr><td colSpan={11} className="text-center text-[var(--tblr-muted)] py-4">{chargement ? t('visasuivi_chargement') : t('visasuivi_recap_vide')}</td></tr>}
            {lignesTriees.map(l => (
              <tr key={l.id}>
                <td>{libelleLot(parLot.get(l.lot_id ?? ''), t('visasuivi_sans_lot'))}</td><td>{l.entreprise_nom}</td><td className="text-center">{l.numero_envoi ?? ''}</td><td>{TYPE_LIBELLES[l.type]}</td>
                <td>{l.designation}</td><td>{l.emetteur}</td><td className="text-center">{l.indice}</td><td>{dateFr(l.date_reception)}</td>
                <td className="text-center">{l.nb_exemplaires ?? ''}</td><td><EtatBadge etat={l.etat} titre={ETAT_COURTS[l.etat]} /></td><td>{l.observations}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
