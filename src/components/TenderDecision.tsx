import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { decisions, evaluate, factors, suggestRatings, weights, type Assessment, type Factor } from '../../shared/tenderDecision';
import type { Tender, TenderPartnerSolicitation, TenderReference } from '../types';
import { apiFetch } from '../lib/api';
import { deadlineParts, formatDeadline } from '../lib/tenderDeadline';

export function TenderDecision({ tender, onSaved }: { tender: Tender; onSaved: (saved: Assessment) => void }) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<Assessment>(tender.bid_assessment ?? { ratings: {}, decision: 'pending', reason: '' });
  const [refs, setRefs] = useState<TenderReference[]>([]);
  const [replies, setReplies] = useState<TenderPartnerSolicitation[]>([]);
  const [load, setLoad] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [save, setSave] = useState<'idle' | 'dirty' | 'saving' | 'saved' | 'failed'>('idle');

  useEffect(() => {
    let current = true;
    const query = '?tender_id=' + encodeURIComponent(tender.id);
    Promise.allSettled([
      apiFetch<TenderReference[]>('/api/tender-references' + query),
      apiFetch<TenderPartnerSolicitation[]>('/api/tender-partner-solicitations' + query),
    ]).then(([references, invitations]) => {
      if (!current) return;
      if (references.status === 'fulfilled') setRefs(references.value);
      if (invitations.status === 'fulfilled') setReplies(invitations.value);
      setLoad(references.status === 'fulfilled' && invitations.status === 'fulfilled' ? 'ready' : 'failed');
    });
    return () => { current = false; };
  }, [tender.id]);

  const auto = suggestRatings(tender, refs, replies);
  const score = evaluate(auto.ratings, draft.ratings);
  const deadline = deadlineParts(tender.submission_deadline);
  const closed = deadline.date && Date.now() > new Date(deadline.date + 'T' + (deadline.time || '23:59') + ':59.999').getTime();
  const reasons = {
    references: t('bid_refs_hint', { n: auto.similar }),
    team: t('bid_team_hint', { n: auto.covered, total: auto.required || '—' }),
    buyer: t('bid_buyer_hint', { n: auto.known }),
    margin: t('bid_margin_hint'),
    capacity: t('bid_capacity_hint', { date: formatDeadline(tender.submission_deadline) }),
    proximity: tender.ville_execution || t('bid_proximity_hint'),
  };
  function edit(changes: Partial<Assessment>) {
    setDraft({ ...draft, ...changes });
    setSave('dirty');
  }
  function changeRating(key: Factor, value: string) {
    const ratings = { ...draft.ratings };
    if (value === '') delete ratings[key];
    else ratings[key] = Number(value);
    edit({ ratings });
  }
  async function submit() {
    setSave('saving');
    try {
      const saved = await apiFetch<Assessment>(`/api/tender-assessments/${tender.id}`, {
        method: 'PUT', body: JSON.stringify(draft),
      });
      setDraft(saved);
      onSaved(saved);
      setSave('saved');
    } catch { setSave('failed'); }
  }

  return <details className="card border rounded-lg p-4 text-sm">
    <summary className="cursor-pointer">
      <strong>{t('bid_title')}</strong>
      <span className="inline-block mx-3 font-semibold tabular-nums">
        {load === 'loading' ? '…' : score.missing.length === factors.length ? t('bid_empty')
          : score.missing.length ? `${score.min}–${score.max} / 100` : `${score.min} / 100`}
      </span>
      <span>{t(closed ? 'bid_closed' : 'bid_' + score.recommendation)}</span>
      <span className="block mt-1 text-xs text-muted">{t('bid_decision')} · {t('bid_' + (tender.bid_assessment?.decision ?? 'pending'))}</span>
    </summary>
    <p className="mt-3 text-xs text-muted">{t('bid_help')}</p>
    {load === 'failed' && <p role="alert">{t('bid_unavailable')}</p>}
    <fieldset disabled={save === 'saving'} className="min-w-0">
      <div className="grid gap-x-5 sm:grid-cols-2 my-3">
        {factors.map(key => {
          const suggested = auto.ratings[key];
          const rating = draft.ratings[key] ?? suggested;
          return <div key={key} className="py-3 border-t">
            <label className="flex items-center justify-between flex-wrap gap-2">
              <span className="font-medium">{t('bid_' + key)} · {rating == null ? '—' : rating * weights[key] / 5}/{weights[key]}</span>
              <select aria-label={t('bid_' + key)} className="tblr-input" value={draft.ratings[key] ?? ''}
                onChange={event => changeRating(key, event.target.value)}>
                <option value="">{suggested == null ? t('bid_unknown') : t('bid_auto', { n: suggested })}</option>
                {[0,1,2,3,4,5].map(n => <option key={n} value={n}>{n} / 5</option>)}
              </select>
            </label>
            <p className="text-xs text-muted mt-1">{reasons[key]}</p>
          </div>;
        })}
      </div>
      <p className="mb-3 text-xs">{t('bid_thresholds')}</p>
      <label>{t('bid_decision')}
        <select className="tblr-input block mt-1" value={draft.decision}
          onChange={e => edit({ decision: e.target.value as Assessment['decision'] })}>
          {decisions.map(d => <option key={d} value={d}>{t('bid_' + d)}</option>)}
        </select>
      </label>
      <label className="block my-3">{t('bid_reason')}
        <textarea className="tblr-input block w-full mt-1" maxLength={1000} rows={2}
          value={draft.reason} onChange={e => edit({ reason: e.target.value })} />
      </label>
      <button type="button" className="btn btn-primary" disabled={save !== 'dirty' && save !== 'failed'}
        onClick={submit}>{t('bid_save')}</button>
      {save === 'saved' && <span className="ml-2" role="status">{t('bid_saved')}</span>}
      {save === 'failed' && <p role="alert">{t('award_save_failed')}</p>}
    </fieldset>
  </details>;
}
