import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { apiFetch } from '../../lib/api';
import { buildProfitability, type PhaseTotals } from '../../lib/profitability';
import { missionsPartAgence } from '../../lib/repartitionContrat';
import type { ContratMOE } from '../../types';

interface TimeByPhase {
  by_phase: Record<string, PhaseTotals>;
  unrated_user_ids: string[];
  costs_available: boolean;
}

const eur = (n: number) => new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(n).replace(/[  ]/g, ' ');
const hours = (h: number) => `${(Math.round(h * 10) / 10).toLocaleString('fr-FR')} h`;

/**
 * Honoraires de l'agence sur chaque phase (sans cotraitants ni sous-traitants)
 * face au coût du temps passé par ses membres. Réservé aux
 * administrateurs et managers (le serveur refuse les autres en 403).
 */
export default function ProjectProfitability({ projectId, honoraires, contrat }: {
  projectId: string;
  /** Honoraires HT de toute l'équipe, avenants approuvés compris. */
  honoraires: number;
  contrat: ContratMOE | null;
}) {
  const { t } = useTranslation();
  const [data, setData] = useState<TimeByPhase | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    apiFetch(`/api/projects/${projectId}/time-by-phase`)
      .then((res: TimeByPhase) => { if (!cancelled) setData(res); })
      .catch((e: any) => { if (!cancelled) setError(e.message || t('profitability_load_error')); });
    return () => { cancelled = true; };
  }, [projectId, t]);

  const result = useMemo(() => (data ? buildProfitability(honoraires, missionsPartAgence(contrat, honoraires), data.by_phase) : null), [data, honoraires, contrat]);
  const equipePartagee = !!contrat?.cotraitants?.length || !!contrat?.sous_traitants?.length;

  if (error) return <p role="alert" className="text-xs text-red-600">{error}</p>;
  if (!data || !result) return null;

  const th = 'px-3 py-2 whitespace-nowrap text-[0.6875rem] font-bold uppercase tracking-wider text-[var(--tblr-muted)] bg-[var(--tblr-surface-2)]';
  const td = 'px-3 py-2 text-right tabular-nums whitespace-nowrap';

  return (
    <div className="pt-2 border-t border-[var(--tblr-border)] space-y-3">
      <div>
        <p className="text-[0.6875rem] font-bold uppercase tracking-wider text-[var(--tblr-muted)]">{t('profitability_title')}</p>
        <p className="text-xs text-[var(--tblr-muted)] mt-0.5">{t('profitability_desc')}</p>
        {equipePartagee && result.total.budget > 0 && (
          <p className="text-xs text-[var(--tblr-muted)] mt-0.5">{t('profitability_agency_share', { agency: eur(result.total.budget), team: eur(honoraires) })}</p>
        )}
      </div>
      {!data.costs_available && <p role="alert" className="text-xs text-amber-600">{t('profitability_no_costs')}</p>}
      {data.costs_available && data.unrated_user_ids.length > 0 && (
        <p role="alert" className="text-xs text-amber-600">{t('profitability_unrated', { count: data.unrated_user_ids.length })}</p>
      )}
      {result.rows.length === 0 ? (
        <p className="text-sm italic text-[var(--tblr-muted)]">{t('profitability_empty')}</p>
      ) : (
        <div role="region" aria-label={t('profitability_title')} tabIndex={0}
          className="relative min-w-0 max-w-full overflow-x-auto rounded-lg border border-[var(--tblr-border)] outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--tblr-primary)]">
          <table className="min-w-full text-sm">
            <thead>
              <tr>
                <th scope="col" className={`${th} text-left`}>{t('profitability_col_phase')}</th>
                <th scope="col" className={`${th} text-right`}>{t('profitability_col_budget')}</th>
                <th scope="col" className={`${th} text-right`}>{t('profitability_col_hours')}</th>
                <th scope="col" className={`${th} text-right`}>{t('profitability_col_billable')}</th>
                <th scope="col" className={`${th} text-right`}>{t('profitability_col_cost')}</th>
                <th scope="col" className={`${th} text-right`}>{t('profitability_col_margin')}</th>
                <th scope="col" className={`${th} text-right`}>{t('profitability_col_fee_hour')}</th>
              </tr>
            </thead>
            <tbody>
              {[...result.rows, result.total].map(row => {
                const isTotal = row.phase === 'TOTAL';
                // Rouge uniquement pour une marge négative : c'est une donnée, pas une décoration.
                const marginColor = row.margin < 0 ? 'text-red-600' : '';
                return (
                  <tr key={row.phase || 'none'} className={`border-t border-[var(--tblr-border)] ${isTotal ? 'font-bold' : ''}`}>
                    <th scope="row" className="px-3 py-2 text-left font-semibold">
                      {isTotal ? t('profitability_total') : row.mission ?? (row.phase === '' ? t('profitability_no_phase') : row.phase)}
                    </th>
                    <td className={td}>{eur(row.budget)}</td>
                    <td className={td}>{row.mission ? '---' : hours(row.hours)}</td>
                    <td className={td}>{row.mission ? '---' : hours(row.billableHours)}</td>
                    <td className={td}>{row.mission ? '---' : eur(row.cost)}</td>
                    <td className={`${td} ${marginColor}`}>
                      {row.mission ? '---' : eur(row.margin)}{!row.mission && row.marginPct != null ? ` (${Math.round(row.marginPct)} %)` : ''}
                    </td>
                    <td className={td}>{row.feePerHour != null ? eur(row.feePerHour) : '---'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {result.rows.some(r => r.mission) && <p className="text-xs text-[var(--tblr-muted)]">{t('profitability_outside_phases')}</p>}
    </div>
  );
}
