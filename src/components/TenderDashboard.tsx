import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { apiFetch } from '../lib/api';
import { formatDeadline } from '../lib/tenderDeadline';
import {
  buildTenderDashboard, DASHBOARD_URGENT_DAYS, DASHBOARD_WINDOW_DAYS, type DashboardSolicitation,
} from '../../shared/tenderDashboard';
import type { Milestone, Tender } from '../types';

type Tracking = Partial<Pick<Tender, 'status' | 'archived'>>;

interface Props {
  /** null tant que la lecture n'a pas réussi : jamais un tableau de bord vide à la place d'une erreur. */
  tenders: Tender[] | null;
  tendersFailed: boolean;
  onRetry: () => void;
  onChange: (id: string, patch: Tracking) => void;
  onEdit: (tender: Tender) => void;
}

function Section({ title, hint, count, tone, children }: {
  title: string; hint: string; count: number; tone?: string; children: ReactNode;
}) {
  return (
    <section className="rounded-lg overflow-hidden" style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', boxShadow: 'var(--tblr-shadow)' }}>
      <header className="flex items-center justify-between gap-4 px-5 py-4" style={{ borderBottom: '1px solid var(--tblr-border)' }}>
        <div>
          <h3 className="text-base font-bold" style={{ color: 'var(--tblr-text)' }}>{title}</h3>
          <p className="text-xs" style={{ color: 'var(--tblr-muted)' }}>{hint}</p>
        </div>
        <span className="text-2xl font-bold tabular-nums" style={{ color: count && tone ? tone : 'var(--tblr-text)' }}>{count}</span>
      </header>
      {children}
    </section>
  );
}

const Empty = ({ children }: { children: ReactNode }) => (
  <p className="px-5 py-6 text-sm" style={{ color: 'var(--tblr-muted)' }}>{children}</p>
);

const rowBorder = { borderBottom: '1px solid var(--tblr-border)' };

export function TenderDashboard({ tenders, tendersFailed, onRetry, onChange, onEdit }: Props) {
  const { t } = useTranslation();
  const [related, setRelated] = useState<{ milestones: Milestone[]; solicitations: DashboardSolicitation[] } | null>(null);
  const [relatedFailed, setRelatedFailed] = useState(false);
  const [showUndated, setShowUndated] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);
  const [lastChange, setLastChange] = useState<{ tender: Tender; undo: Tracking; message: string } | null>(null);

  const loadRelated = useCallback(async () => {
    setRelatedFailed(false);
    try {
      const [milestones, solicitations] = await Promise.all([
        apiFetch<Milestone[]>('/api/milestones'),
        apiFetch<DashboardSolicitation[]>('/api/tender-partner-solicitations?view=summary'),
      ]);
      setRelated({ milestones, solicitations });
    } catch (err) {
      console.error('Tender dashboard fetch failed:', err);
      setRelatedFailed(true);
    }
  }, []);
  // Relu quand la liste change : la fenêtre de modification enregistre aussi les jalons.
  useEffect(() => { void loadRelated(); }, [loadRelated, tenders]);

  const board = useMemo(
    () => tenders && related ? buildTenderDashboard(tenders, related.milestones, related.solicitations) : null,
    [tenders, related],
  );

  const save = async (tender: Tender, patch: Tracking) => {
    setBusyId(tender.id);
    setSaveFailed(false);
    try {
      await apiFetch(`/api/tenders/${tender.id}/tracking`, { method: 'PUT', body: JSON.stringify(patch) });
      onChange(tender.id, patch);
      return true;
    } catch (err) {
      console.error(err);
      setSaveFailed(true);
      return false;
    } finally { setBusyId(null); }
  };
  const act = async (tender: Tender, patch: Tracking, undo: Tracking, message: string) => {
    if (await save(tender, patch)) setLastChange({ tender, undo, message });
  };
  const undoLast = async () => {
    if (lastChange && await save(lastChange.tender, lastChange.undo)) setLastChange(null);
  };

  if (tendersFailed || relatedFailed) {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-3 text-sm" style={{ color: 'var(--tblr-danger-ink)' }}>
        {t('tender_dash_load_error')}
        <button type="button" className="btn btn-secondary" onClick={() => { if (tendersFailed) onRetry(); if (relatedFailed) void loadRelated(); }}>{t('tender_dash_retry')}</button>
      </div>
    );
  }
  if (!board) return <p role="status" className="text-sm" style={{ color: 'var(--tblr-muted)' }}>{t('loading')}</p>;

  const titleLink = (tender: Tender) => (
    <Link to={`/tenders/${tender.id}`} className="text-sm font-medium hover:underline" style={{ color: 'var(--tblr-text)' }}>{tender.title}</Link>
  );

  return (
    <div className="space-y-5">
      {saveFailed && <p role="alert" className="text-sm" style={{ color: 'var(--tblr-danger-ink)' }}>{t('tender_dash_save_error')}</p>}
      {lastChange && (
        <div role="status" className="flex flex-wrap items-center gap-3 text-sm" style={{ color: 'var(--tblr-text)' }}>
          {lastChange.message}
          <button type="button" className="btn btn-secondary" disabled={!!busyId} onClick={undoLast}>{t('tender_dash_undo')}</button>
        </div>
      )}

      <Section title={t('tender_dash_upcoming')} hint={t('tender_dash_upcoming_hint', { days: DASHBOARD_WINDOW_DAYS })} count={board.upcoming.length}>
        {board.upcoming.length === 0 && <Empty>{t('tender_dash_upcoming_empty', { days: DASHBOARD_WINDOW_DAYS })}</Empty>}
        <ul>
          {board.upcoming.map(item => {
            const color = item.daysLeft <= DASHBOARD_URGENT_DAYS ? 'var(--tblr-warning-ink)' : 'var(--tblr-text)';
            return (
              <li key={item.key} className="flex flex-wrap md:flex-nowrap items-center gap-x-4 gap-y-1 px-5 py-3" style={rowBorder}>
                <div className="w-28 shrink-0 text-sm font-semibold tabular-nums" style={{ color }}>
                  {item.date.split('-').reverse().join('/')}
                  {item.time && <span className="block text-xs font-normal" style={{ color: 'var(--tblr-muted)' }}>{item.time}</span>}
                </div>
                <div className="md:w-44 shrink-0 text-sm" style={{ color: 'var(--tblr-muted)' }}>{item.label || t('tender_dash_kind_' + item.kind)}</div>
                <div className="basis-full md:basis-0 grow min-w-0">
                  {titleLink(item.tender)}
                  {item.tender.client && <span className="block text-xs" style={{ color: 'var(--tblr-muted)' }}>{item.tender.client}</span>}
                </div>
                <span className="text-sm font-semibold tabular-nums whitespace-nowrap" style={{ color }}>
                  {item.daysLeft === 0 ? t('tender_dash_today') : t('tender_dash_days_left', { days: item.daysLeft })}
                </span>
              </li>
            );
          })}
        </ul>
        {board.withoutDeadline.length > 0 && (
          <div className="px-5 py-3 text-sm" style={{ background: 'var(--tblr-warning-bg)', color: 'var(--tblr-warning-ink)' }}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span>{t('tender_dash_undated', { count: board.withoutDeadline.length })}</span>
              <button type="button" className="btn btn-secondary" aria-expanded={showUndated} onClick={() => setShowUndated(v => !v)}>{t('tender_dash_fill_dates')}</button>
            </div>
            {showUndated && (
              <ul className="mt-2">
                {board.withoutDeadline.map(tender => (
                  <li key={tender.id} className="flex items-center justify-between gap-3 py-2" style={{ borderTop: '1px solid var(--tblr-warning-border)' }}>
                    <span className="min-w-0">{tender.title}</span>
                    <button type="button" className="btn btn-secondary shrink-0" onClick={() => onEdit(tender)}>{t('tender_dash_edit')}</button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </Section>

      <div className="grid gap-5 lg:grid-cols-2 items-start">
        <Section title={t('tender_dash_expired')} hint={t('tender_dash_expired_hint')} count={board.expired.length} tone="var(--tblr-danger-ink)">
          {board.expired.length === 0 && <Empty>{t('tender_dash_expired_empty')}</Empty>}
          <ul>
            {board.expired.map(({ tender, daysLate }) => (
              <li key={tender.id} className="px-5 py-3" style={rowBorder}>
                {titleLink(tender)}
                <p className="text-xs" style={{ color: 'var(--tblr-muted)' }}>
                  <span style={{ color: 'var(--tblr-danger-ink)' }}>
                    {formatDeadline(tender.submission_deadline)}, {daysLate === 0 ? t('tender_dash_late_today') : t('tender_dash_late', { count: daysLate })}
                  </span>
                  {tender.client && ` · ${tender.client}`}
                </p>
                <div className="flex flex-wrap gap-2 mt-2">
                  <button type="button" className="btn btn-secondary" disabled={busyId === tender.id}
                    onClick={() => act(tender, { status: 'Submitted' }, { status: 'Draft' }, t('tender_dash_submitted_done', { title: tender.title }))}>{t('tender_dash_mark_submitted')}</button>
                  <button type="button" className="btn btn-secondary" disabled={busyId === tender.id}
                    onClick={() => act(tender, { archived: true }, { archived: false }, t('tender_dash_archived_done', { title: tender.title }))}>{t('tender_dash_archive')}</button>
                </div>
              </li>
            ))}
          </ul>
        </Section>

        <Section title={t('tender_dash_unsolicited')} hint={t('tender_dash_unsolicited_hint')} count={board.withoutSolicitation.length} tone="var(--tblr-warning-ink)">
          {board.withoutSolicitation.length === 0 && <Empty>{t('tender_dash_unsolicited_empty')}</Empty>}
          <ul>
            {board.withoutSolicitation.map(tender => {
              const specialties = (tender.specialties_list || []).map(s => s.specialty_name).filter(Boolean).join(', ');
              return (
                <li key={tender.id} className="px-5 py-3" style={rowBorder}>
                  {titleLink(tender)}
                  <p className="text-xs" style={{ color: 'var(--tblr-muted)' }}>
                    {[tender.client, specialties || t('tender_dash_no_specialty')].filter(Boolean).join(' · ')}
                  </p>
                  <Link to={`/tenders/${tender.id}?tab=partenaires`} className="btn btn-secondary mt-2">{t('tender_dash_solicit')}</Link>
                </li>
              );
            })}
          </ul>
        </Section>
      </div>
    </div>
  );
}
