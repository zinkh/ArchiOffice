import React from 'react';
import { useTranslation } from 'react-i18next';
import type { subcontractorBilling } from '../lib/subcontractorBilling';

const currency = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });
export const formatCentsHT = (cents: number) => currency.format(cents / 100);

export function SubcontractorBilling({ rows, editing }: {
  rows: ReturnType<typeof subcontractorBilling>['rows'];
  editing: boolean;
}) {
  const { t } = useTranslation();
  if (!rows.length) return null;
  const over = rows.filter(r => r.limit !== null && r.prior + r.current > r.limit);
  return (
    <section className="space-y-2">
      <h4 className="text-sm font-bold">{t('note_st_tracking', { defaultValue: 'Facturation des sous-traitants HT' })}</h4>
      <p className="text-xs text-[var(--tblr-muted)]">{t('note_st_scope', { defaultValue: 'Toutes les notes du contrat, brouillons inclus. Les montants indiquent les parts facturées, indépendamment des règlements.' })}</p>
      {over.length > 0 && (
        <div role="alert" className="rounded border border-red-300 bg-red-50 p-2 text-xs font-semibold text-red-800">
          {over.map(r => <p key={r.key}>{t('note_st_excess', { defaultValue: '{{name}} dépasse le plafond de {{amount}}.', name: r.name, amount: formatCentsHT(r.prior + r.current - r.limit!) })}</p>)}
        </div>
      )}
      <div className="overflow-x-auto rounded-lg border border-[var(--tblr-border)]">
        <table className="w-full whitespace-nowrap text-right text-xs tabular-nums">
          <thead className="bg-[var(--tblr-surface-2)] text-[var(--tblr-muted)]">
            <tr>
              <th className="p-2 text-left">{t('note_st_name', { defaultValue: 'Sous-traitant' })}</th>
              <th className="p-2">{t('note_st_limit', { defaultValue: 'Plafond du contrat' })}</th>
              {editing && <th className="p-2">{t('note_st_prior', { defaultValue: 'Autres notes' })}</th>}
              {editing && <th className="p-2">{t('projectdetail_note_period_pct', { defaultValue: 'Cette note' })}</th>}
              <th className="p-2">{t('note_st_total', { defaultValue: 'Cumul HT' })}</th>
              <th className="p-2">{t('note_st_remaining', { defaultValue: 'Reste à facturer' })}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(row => {
              const total = row.prior + row.current;
              const balance = row.limit === null ? null : row.limit - total;
              return (
                <tr key={row.key} className="border-t border-[var(--tblr-border)]">
                  <th scope="row" className="p-2 text-left">{row.name}</th>
                  <td className="p-2">{row.limit === null ? t('note_st_missing', { defaultValue: 'Non renseigné' }) : formatCentsHT(row.limit)}</td>
                  {editing && <td className="p-2">{formatCentsHT(row.prior)}</td>}
                  {editing && <td className="p-2">{formatCentsHT(row.current)}</td>}
                  <td className="p-2 font-semibold">{formatCentsHT(total)}</td>
                  <td className={balance !== null && balance < 0 ? 'p-2 font-bold text-red-600' : 'p-2'}>
                    {balance === null ? '—' : balance === 0 ? t('note_st_reached', { defaultValue: 'Plafond atteint' }) : formatCentsHT(balance)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
