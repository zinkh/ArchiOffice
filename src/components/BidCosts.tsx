import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { balance, cost, fields, reasons, type Costs } from '../../shared/bidCosts';
import { apiFetch } from '../lib/api';
import type { Tender } from '../types';

function money(cents: number | null, locale: string) {
  return cents === null ? '—' : (cents / 100).toLocaleString(locale, { style: 'currency', currency: 'EUR' });
}

export function BidCosts({ tender, saved }: { tender: Tender; saved: (data: Costs) => void }) {
  const { t, i18n } = useTranslation();
  const [data, setData] = useState<Costs>(tender.bid_costs ?? {
    hours: null, rate: null, expenses: null, fees: null, reason: null,
  });
  const [state, setState] = useState('idle');
  return <form className="p-5 rounded-lg border bg-[var(--tblr-bg-surface)]" onSubmit={async event => {
    event.preventDefault();
    setState('saving');
    try {
      await apiFetch('/api/tenders/' + tender.id + '/bid-costs', { method: 'PUT', body: JSON.stringify(data) });
      saved(data);
      setState('done');
    } catch { setState('error'); }
  }}>
    <h3 className="font-bold text-sm">{t('bid_balance_title')}</h3>
    <p className="text-xs my-2">{t('bid_balance_hint')}</p>
    <fieldset disabled={state === 'saving'} onChange={() => setState('idle')} className="grid gap-3 sm:grid-cols-2 text-sm">
      {fields.map(key => key === 'fees' && tender.status !== 'Won' ? null :
        <label key={key}>{t('bid_balance_' + key)}
          <input type="number" step="0.01" min="0" max={key === 'rate' || key === 'hours' ? 100000 : 1e9}
            className="block rounded border w-full p-2 bg-transparent" defaultValue={data[key] ?? ''}
            onChange={e => setData({ ...data, [key]: e.target.value === '' ? null : e.target.valueAsNumber })} />
        </label>)}
      {tender.status === 'Lost' && <label>{t('bid_balance_reason')}
        <select className="block rounded border w-full p-2 bg-[var(--tblr-bg-surface)]" value={data.reason ?? ''}
          onChange={e => setData({ ...data, reason: (e.target.value || null) as Costs['reason'] })}>
          <option value="">{t('bid_balance_unknown')}</option>
          {reasons.map(key => <option key={key} value={key}>{t('bid_balance_' + key)}</option>)}
        </select>
      </label>}
      <strong>{t('bid_balance_cost')} · {money(cost(data), i18n.language)}</strong>
      <button className="rounded bg-[var(--tblr-primary)] p-2 text-white">{t('save')}</button>
    </fieldset>
    {state === 'error' && <p role="alert">{t('bid_balance_error')}</p>}
    {state === 'done' && <p role="status">{t('bid_balance_done')}</p>}
  </form>;
}

export function BidBalance({ rows }: { rows: Tender[] }) {
  const { t, i18n } = useTranslation();
  const b = balance(rows);
  if (!b.total) return null;
  return <details className="border rounded-lg p-4 mb-4 text-sm">
    <summary className="cursor-pointer font-semibold">{t('bid_balance_balance')} · {b.known}/{b.total} {t('bid_balance_complete')}</summary>
    <div className="grid gap-3 sm:grid-cols-3 my-3">
      <div>{t('bid_balance_spend')} <strong>{money(b.known ? b.spend : null, i18n.language)}</strong></div>
      <div>{t('bid_balance_fees')} <strong>{money(b.missingFees ? null : b.fees, i18n.language)}</strong></div>
      <div>{t('bid_balance_ratio')} <strong>{b.ratio === null ? '—' : b.ratio.toLocaleString(i18n.language, { style: 'percent', maximumFractionDigits: 2 })}</strong></div>
    </div>
    <p className="text-xs">{t('bid_balance_scope')}</p>
    {b.losses.size > 0 && <div className="mt-3 flex flex-wrap gap-3"><strong>{t('bid_balance_reason')}</strong>
      {[...b.losses].sort((a,b) => b[1] - a[1]).map(([key, n]) =>
        <span key={key ?? 'unknown'}>{t('bid_balance_' + (key ?? 'unknown'))} · {n}</span>)}
    </div>}
  </details>;
}
