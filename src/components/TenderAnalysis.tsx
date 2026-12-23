import { deadlineParts } from '../lib/tenderDeadline';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { choices, classify, suggest, type Facets } from '../../shared/tenderFacets';
import { awardCategory } from '../../shared/awardCategories';
import type { Tender } from '../types';
import { apiFetch } from '../lib/api';

export function FacetFields({ value, change, row, endpoint }: {
  value: Facets; change: (next: Facets) => void; row?: Parameters<typeof suggest>[0]; endpoint?: string;
}) {
  const { t } = useTranslation();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const auto = row && suggest(row);
  async function update(next: Facets) {
    if (!endpoint) return change(next);
    setSaving(true);
    setError(false);
    try {
      await apiFetch(endpoint, { method: 'PUT', body: JSON.stringify({ facets: next }) });
      change(next);
    } catch { setError(true); }
    finally { setSaving(false); }
  }
  return <details className="my-3 text-sm">
    <summary className="cursor-pointer font-medium text-blue-600">
      {t(endpoint ? 'ta_edit' : 'ta_filters')} · {Object.keys(value).length}
    </summary>
    <div className="grid gap-3 mt-3" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%, 12rem),1fr))' }}>
      {Object.entries(choices).map(([field, options]) => <label key={field}>{t('ta_' + field)}
        <select className="tblr-input block w-full mt-1" disabled={saving} value={value[field] || ''}
          onChange={event => {
            const next = { ...value };
            if (event.target.value) next[field] = event.target.value;
            else delete next[field];
            update(next);
          }}>
          <option value="">{auto ? t('award_auto', { category: t('ta_' + auto[field]) }) : t('ta_all')}</option>
          {[...options, 'unknown'].map(key => <option key={key} value={key}>{t('ta_' + key)}</option>)}
        </select>
      </label>)}
    </div>
    {!endpoint && <button type="button" className="btn btn-sm mt-2" onClick={() => change({})}>{t('ta_clear')}</button>}
    {error && <p role="alert">{t('award_save_failed')}</p>}
  </details>;
}

export function results(rows: Tender[]) {
  const won = rows.filter(r => r.status === 'Won');
  const lost = rows.filter(r => r.status === 'Lost').length;
  const waiting = rows.filter(r => r.status === 'Submitted').length;
  const fees = won.map(r => r.honoraires_retenus_montant).filter(v => v != null && Number(v) > 0);
  return [rows.length, waiting + won.length + lost, waiting, won.length, lost,
    won.length + lost ? Math.round(100 * won.length / (won.length + lost)) + ' %' : '—',
    fees.length ? fees.reduce<number>((sum, v) => sum + Number(v), 0).toLocaleString('fr-FR') + ' €' : '—'];
}

export function CommercialStats({ rows }: { rows: Tender[] }) {
  const { t } = useTranslation();
  const [axis, setAxis] = useState('category');
  const groups = new Map<string, Tender[]>();
  for (const row of rows) {
    const { date } = deadlineParts(row.submission_deadline);
    const month = Number(date.slice(5, 7));
    const quarter = month >= 1 && month <= 12
      ? date.slice(0, 4) + ' · ' + t('ta_q') + Math.ceil(month / 3) : '';
    const key = axis === 'category' ? t('award_cat_' + (row.project_category || awardCategory(row.title)))
      : axis === 'quarter' ? quarter : axis === 'client' ? row.client : axis === 'year' ? date.slice(0, 4)
      : t('ta_' + classify(row)[axis]);
    const label = key || t('ta_unknown');
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label)!.push(row);
  }
  const axes = ['category', 'client', 'year', 'quarter', ...Object.keys(choices)];
  return <details className="card border rounded-lg p-4 text-sm">
    <summary className="cursor-pointer font-semibold">{t('ta_report')} · {rows.length}</summary>
    <label className="block my-3">{t('ta_group')}
      <select className="tblr-input ml-2" value={axis} onChange={e => setAxis(e.target.value)}>
        {axes.map(key => <option key={key} value={key}>{t('ta_' + key)}</option>)}
      </select>
    </label>
    <div role="region" aria-label={t('ta_report')} tabIndex={0} className="overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--tblr-primary)]"><table className="table w-full text-right whitespace-nowrap">
      <thead><tr><th scope="col" className="text-left">{t('ta_' + axis)}</th>
        {['files','sent','waiting','won','lost','rate','fees'].map(k => <th scope="col" key={k}>{t('ta_' + k)}</th>)}
      </tr></thead>
      <tbody>{Array.from(groups).sort((a,b) => axis === 'year' || axis === 'quarter' ? b[0].localeCompare(a[0]) : b[1].length - a[1].length).map(([label, items]) =>
        <tr key={label}><td className="text-left">{label}</td>{results(items).map((v,i) => <td key={i}>{v}</td>)}</tr>)}</tbody>
      <tfoot><tr className="font-semibold"><td className="text-left">Total</td>{results(rows).map((v,i) => <td key={i}>{v}</td>)}</tr></tfoot>
    </table></div>
    <p className="text-xs text-muted mt-2">{t('ta_note')}</p>
  </details>;
}
