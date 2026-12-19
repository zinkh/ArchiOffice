import { useState, useEffect, lazy, Suspense, FormEvent } from 'react';
import {
  IconPlus, IconRss, IconTrash, IconEdit, IconX, IconRefresh, IconExternalLink,
  IconCheck, IconEye, IconEyeOff, IconAlertTriangle, IconInbox, IconSearch
} from '@tabler/icons-react';
import { motion, AnimatePresence } from 'motion/react';
import { launchOriginRef } from '../lib/launchOrigin';
import { useTranslation } from 'react-i18next';
import { fetchJson, apiFetch } from '../lib/api';
import { MobileAccordionTable } from './MobileAccordionTable';
import { Pagination } from './ui/Pagination';
import { Toast } from './ui/Toast';
import { useToastWithUndo } from '../hooks/useToastWithUndo';
import { useSettings } from '../hooks/useSettings';
import { MatchDetailContent, StatusBadge, type TFn } from './tenderRss/MatchDetailContent';
import type { TenderRssSource, TenderRssMatch, TenderSourceType, BoampTypeMarche } from '../types';
import { FRENCH_REGIONS, regionIdForDepartements, regionIdForNuts } from '../lib/frenchRegions';

// MapLibre est lourd : la carte de situation ne se charge qu'à la première annonce ouverte.
const MatchLocationMap = lazy(() => import('./tenderRss/MatchLocationMap'));

const DISMISS_UNDO_MS = 10000;
const WATCH_UNDO_MS = 10000;

const BOAMP_TYPES: BoampTypeMarche[] = ['TRAVAUX', 'SERVICES', 'FOURNITURES'];
// Miroir de TED_CPV_ARCHITECTURE (server/tenderTedConnector.ts) : services
// d'architecture, d'ingénierie et d'urbanisme.
const TED_CPV_ARCHITECTURE = [
  '71200000', '71210000', '71220000', '71221000', '71222000', '71223000', '71230000', '71240000', '71250000',
  '71300000', '71310000', '71400000', '71410000', '71420000',
];

type ConnectorType = Exclude<TenderSourceType, 'rss'>;

const emptySourceForm = {
  name: '', url: '', enabled: true, includeKeywordsText: '', excludeKeywordsText: '',
  sourceType: 'rss' as TenderSourceType,
  boampDepartementsText: '',
  boampTypesMarche: [] as BoampTypeMarche[],
  boampAvisInitiaux: true,
  boampJoursRecents: 7,
  tedPaysText: 'FRA',
  tedNutsText: '',
  tedCpvText: '',
  tedAvisInitiaux: true,
  tedJoursRecents: 7,
};

interface ConnectorPreview {
  count: number;
  jours_recents: number;
  degraded: boolean;
  sample: { title: string; pouvoir_adjudicateur: string | null; date_limite_reponse: string | null; link: string | null }[];
}

const splitCodes = (text: string) => [...new Set(text.split(/[,;\s]+/).map(d => d.trim().toUpperCase()).filter(Boolean))];
const parseDepartements = (text: string) => splitCodes(text).filter(d => /^(\d{2,3}|2A|2B)$/.test(d));
const parsePays = (text: string) => splitCodes(text).filter(p => /^[A-Z]{3}$/.test(p));
const parseNuts = (text: string) => splitCodes(text).filter(n => /^[A-Z]{2}[A-Z0-9]{0,3}$/.test(n));
const parseCpv = (text: string) => splitCodes(text).filter(c => /^\d{2,8}$/.test(c)).map(c => c.padEnd(8, '0'));

function describeBoampConfig(source: TenderRssSource, t: TFn): string {
  const cfg = source.boamp_config || {};
  const deps = cfg.departements?.length ? cfg.departements.join(', ') : t('tender_rss_boamp_criteria_all_france');
  const types = cfg.types_marche?.length
    ? cfg.types_marche.map(ty => t(`tender_rss_boamp_type_${ty.toLowerCase()}`)).join(', ')
    : t('tender_rss_boamp_criteria_all_types');
  return `${deps} · ${types} · ${t('tender_rss_boamp_criteria_days', { days: cfg.jours_recents ?? 7 })}`;
}

function describeTedConfig(source: TenderRssSource, t: TFn): string {
  const cfg = source.ted_config || {};
  const pays = cfg.pays?.length ? cfg.pays.join(', ') : t('tender_rss_ted_criteria_all_countries');
  const nuts = cfg.nuts?.length ? `NUTS ${cfg.nuts.join(', ')}` : null;
  const cpv = cfg.cpv?.length ? `CPV ${cfg.cpv.length > 3 ? `${cfg.cpv.slice(0, 3).join(', ')}…` : cfg.cpv.join(', ')}` : t('tender_rss_ted_criteria_all_cpv');
  return [pays, nuts, cpv, t('tender_rss_boamp_criteria_days', { days: cfg.jours_recents ?? 7 })].filter(Boolean).join(' · ');
}

function describeSource(source: TenderRssSource, t: TFn): string {
  if (source.source_type === 'boamp') return describeBoampConfig(source, t);
  if (source.source_type === 'ted') return describeTedConfig(source, t);
  return source.url;
}

export function TenderRssWatch() {
  const { t } = useTranslation();
  const { settings } = useSettings();
  const boampEnabled = !!(settings as any)?.tender_boamp_enabled;
  const tedEnabled = !!(settings as any)?.tender_ted_enabled;
  const connectorEnabled: Record<ConnectorType, boolean> = { boamp: boampEnabled, ted: tedEnabled };

  const [sources, setSources] = useState<TenderRssSource[]>([]);
  const [matches, setMatches] = useState<TenderRssMatch[]>([]);
  const [loading, setLoading] = useState(true);
  const [polling, setPolling] = useState(false);
  const { toast, showToast, clearToast } = useToastWithUndo();

  const [selectedMatchId, setSelectedMatchId] = useState<string | null>(null);
  const selectedMatch = matches.find(m => m.id === selectedMatchId) || null;

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [isBulkDeleting, setIsBulkDeleting] = useState(false);

  const [isSourceModalOpen, setIsSourceModalOpen] = useState(false);
  const [editingSource, setEditingSource] = useState<TenderRssSource | null>(null);
  const [sourceForm, setSourceForm] = useState(emptySourceForm);
  const [isSaving, setIsSaving] = useState(false);
  const [connectorPreview, setConnectorPreview] = useState<ConnectorPreview | null>(null);
  const [isTestingConnector, setIsTestingConnector] = useState(false);
  const [pageSize, setPageSize] = useState(50);
  const [searchQuery, setSearchQuery] = useState('');

  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [revision, setRevision] = useState(0);
  const [pending, setPending] = useState(true);
  const [failed, setFailed] = useState(false);
  const search = searchQuery.trim();
  const refreshMatches = () => setRevision(n => n + 1);
  const fetchSources = () => fetchJson<TenderRssSource[]>('/api/tender-rss-sources').then(setSources);

  useEffect(() => {
    fetchSources()
      .catch(() => showToast(t('tender_rss_load_error'), 'error'))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    setSelectedIds(new Set());
    setSelectedMatchId(null);
  }, [page, pageSize, search]);

  useEffect(() => {
    const controller = new AbortController();
    setPending(true);
    setFailed(false);
    const timer = setTimeout(async () => {
      try {
        const params = new URLSearchParams({ page: String(page), size: String(pageSize), q: search });
        const result = await fetchJson<{ items: TenderRssMatch[]; total: number }>(
          `/api/tender-rss-matches?${params}`, { signal: controller.signal });
        if (controller.signal.aborted) return;
        const last = Math.max(1, Math.ceil(result.total / pageSize));
        if (page > last) return setPage(last);
        setTotal(result.total);
        setMatches(result.items);
        setPending(false);
      } catch {
        if (!controller.signal.aborted) {
          setFailed(true);
          setPending(false);
        }
      }
    }, search ? 250 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [page, pageSize, search, revision]);

  const handleOpenCreateSource = () => {
    setEditingSource(null);
    setSourceForm(emptySourceForm);
    setConnectorPreview(null);
    setIsSourceModalOpen(true);
  };

  const handleOpenEditSource = (source: TenderRssSource) => {
    setEditingSource(source);
    const cfg = source.boamp_config || {};
    const ted = source.ted_config || {};
    const sourceType: TenderSourceType = source.source_type === 'boamp' || source.source_type === 'ted' ? source.source_type : 'rss';
    setSourceForm({
      name: source.name,
      url: sourceType === 'rss' ? source.url : '',
      enabled: source.enabled,
      includeKeywordsText: (source.include_keywords || []).join(', '),
      excludeKeywordsText: (source.exclude_keywords || []).join(', '),
      sourceType,
      boampDepartementsText: (cfg.departements || []).join(', '),
      boampTypesMarche: cfg.types_marche || [],
      boampAvisInitiaux: cfg.avis_initiaux_seulement !== false,
      boampJoursRecents: cfg.jours_recents ?? 7,
      tedPaysText: (ted.pays || (sourceType === 'ted' ? [] : ['FRA'])).join(', '),
      tedNutsText: (ted.nuts || []).join(', '),
      tedCpvText: (ted.cpv || []).join(', '),
      tedAvisInitiaux: ted.avis_initiaux_seulement !== false,
      tedJoursRecents: ted.jours_recents ?? 7,
    });
    setConnectorPreview(null);
    setIsSourceModalOpen(true);
  };

  const parseKeywords = (text: string) => text.split(',').map(k => k.trim()).filter(Boolean);

  const buildBoampConfig = () => ({
    departements: parseDepartements(sourceForm.boampDepartementsText),
    types_marche: sourceForm.boampTypesMarche,
    avis_initiaux_seulement: sourceForm.boampAvisInitiaux,
    jours_recents: sourceForm.boampJoursRecents,
  });

  const toggleBoampType = (type: BoampTypeMarche) => {
    setSourceForm(prev => ({
      ...prev,
      boampTypesMarche: prev.boampTypesMarche.includes(type)
        ? prev.boampTypesMarche.filter(ty => ty !== type)
        : [...prev.boampTypesMarche, type],
    }));
  };

  const buildTedConfig = () => ({
    pays: parsePays(sourceForm.tedPaysText),
    nuts: parseNuts(sourceForm.tedNutsText),
    cpv: parseCpv(sourceForm.tedCpvText),
    avis_initiaux_seulement: sourceForm.tedAvisInitiaux,
    jours_recents: sourceForm.tedJoursRecents,
  });

  const handleTestConnector = async (connector: ConnectorType) => {
    setIsTestingConnector(true);
    setConnectorPreview(null);
    try {
      const result = await apiFetch<ConnectorPreview>(`/api/tender-rss-sources/${connector}/preview`, {
        method: 'POST',
        body: JSON.stringify({
          boamp_config: connector === 'boamp' ? buildBoampConfig() : undefined,
          ted_config: connector === 'ted' ? buildTedConfig() : undefined,
          include_keywords: parseKeywords(sourceForm.includeKeywordsText),
          exclude_keywords: parseKeywords(sourceForm.excludeKeywordsText),
        }),
      });
      setConnectorPreview(result);
    } catch (err: any) {
      showToast(err?.message || t(`tender_rss_${connector}_test_error`), 'error');
    } finally {
      setIsTestingConnector(false);
    }
  };

  const handleSaveSource = async (e: FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    try {
      const payload = {
        name: sourceForm.name,
        url: sourceForm.url,
        enabled: sourceForm.enabled,
        source_type: sourceForm.sourceType,
        boamp_config: sourceForm.sourceType === 'boamp' ? buildBoampConfig() : undefined,
        ted_config: sourceForm.sourceType === 'ted' ? buildTedConfig() : undefined,
        include_keywords: parseKeywords(sourceForm.includeKeywordsText),
        exclude_keywords: parseKeywords(sourceForm.excludeKeywordsText)
      };
      if (editingSource) {
        await apiFetch(`/api/tender-rss-sources/${editingSource.id}`, { method: 'PUT', body: JSON.stringify(payload) });
      } else {
        await apiFetch('/api/tender-rss-sources', { method: 'POST', body: JSON.stringify(payload) });
      }
      await fetchSources();
      setIsSourceModalOpen(false);
      showToast(editingSource ? t('tender_rss_source_updated') : t('tender_rss_source_created'));
    } catch (err: any) {
      showToast(err?.message || t('tender_rss_save_error'), 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeleteSource = async (source: TenderRssSource) => {
    if (!confirm(t('tender_rss_confirm_delete_source', { name: source.name }))) return;
    try {
      await apiFetch(`/api/tender-rss-sources/${source.id}`, { method: 'DELETE' });
      refreshMatches();
      await fetchSources();
      showToast(t('tender_rss_source_deleted'));
    } catch (err: any) {
      showToast(err?.message || t('tender_rss_save_error'), 'error');
    }
  };

  const handlePollNow = async () => {
    setPolling(true);
    try {
      await apiFetch('/api/tender-rss-sources/poll-now', { method: 'POST' });
      refreshMatches();
      await fetchSources();
      showToast(t('tender_rss_poll_done'));
    } catch (err: any) {
      showToast(err?.message || t('tender_rss_poll_error'), 'error');
    } finally {
      setPolling(false);
    }
  };

  const deselect = (id: string) => setSelectedIds(prev => {
    if (!prev.has(id)) return prev;
    const next = new Set(prev);
    next.delete(id);
    return next;
  });

  const handleMarkRead = async (match: TenderRssMatch) => {
    try {
      await apiFetch(`/api/tender-rss-matches/${match.id}`, { method: 'PUT', body: JSON.stringify({ status: 'read' }) });
      refreshMatches();
    } catch (err: any) {
      showToast(err?.message || t('tender_rss_save_error'), 'error');
    }
  };

  const handleDismiss = async (match: TenderRssMatch) => {
    const previousStatus = match.status;
    try {
      await apiFetch(`/api/tender-rss-matches/${match.id}`, { method: 'PUT', body: JSON.stringify({ status: 'dismissed' }) });
      refreshMatches();
      setSelectedMatchId(prev => prev === match.id ? null : prev);
      deselect(match.id);
      showToast(t('tender_rss_dismissed_toast', { title: match.title }), 'success', {
        duration: DISMISS_UNDO_MS,
        action: { label: t('tender_rss_undo'), onClick: () => handleUndoStatus(match, previousStatus) }
      });
    } catch (err: any) {
      showToast(err?.message || t('tender_rss_save_error'), 'error');
    }
  };

  const handleWatch = async (match: TenderRssMatch) => {
    const previousStatus = match.status;
    try {
      await apiFetch(`/api/tender-rss-matches/${match.id}`, { method: 'PUT', body: JSON.stringify({ status: 'watched' }) });
      refreshMatches();
      setSelectedMatchId(prev => prev === match.id ? null : prev);
      deselect(match.id);
      showToast(t('tender_rss_watched_toast', { title: match.title }), 'success', {
        duration: WATCH_UNDO_MS,
        action: { label: t('tender_rss_undo'), onClick: () => handleUndoStatus(match, previousStatus) }
      });
    } catch (err: any) {
      showToast(err?.message || t('tender_rss_save_error'), 'error');
    }
  };

  const handleUndoStatus = async (match: TenderRssMatch, previousStatus: TenderRssMatch['status']) => {
    clearToast();
    try {
      await apiFetch(`/api/tender-rss-matches/${match.id}`, { method: 'PUT', body: JSON.stringify({ status: previousStatus }) });
      refreshMatches();
    } catch (err: any) {
      showToast(err?.message || t('tender_rss_save_error'), 'error');
    }
  };

  const toggleSelected = (id: string, checked: boolean) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (checked) next.add(id); else next.delete(id);
      return next;
    });
  };

  const pageIds = matches.filter(m => m.status === 'new' || m.status === 'read').map(m => m.id);
  const allPageSelected = pageIds.length > 0 && pageIds.every(id => selectedIds.has(id));

  const toggleSelectAllOnPage = (checked: boolean) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      pageIds.forEach(id => checked ? next.add(id) : next.delete(id));
      return next;
    });
  };

  const handleBulkDelete = async () => {
    const ids = [...selectedIds];
    if (ids.length === 0) return;
    if (!confirm(t('tender_rss_bulk_delete_confirm', { count: ids.length }))) return;
    setIsBulkDeleting(true);
    try {
      await apiFetch('/api/tender-rss-matches/bulk-delete', { method: 'POST', body: JSON.stringify({ ids }) });
      refreshMatches();
      setSelectedIds(new Set());
      setSelectedMatchId(prev => prev && ids.includes(prev) ? null : prev);
      showToast(t('tender_rss_bulk_delete_done', { count: ids.length }));
    } catch (err: any) {
      showToast(err?.message || t('tender_rss_bulk_delete_error'), 'error');
    } finally {
      setIsBulkDeleting(false);
    }
  };

  const pagination = (
    <Pagination
      currentPage={page}
      totalPages={Math.ceil(total / pageSize)}
      totalItems={total}
      pageSize={pageSize}
      onPageChange={setPage}
      style={{ borderTop: '1px solid var(--tblr-border)' }}
    />
  );

  if (loading) {
    return <div className="py-10 text-center text-sm" style={{ color: 'var(--tblr-muted)' }}>{t('tender_rss_loading')}</div>;
  }

  return (
    <div className="space-y-6">
      {/* Sources panel */}
      <div
        className="rounded-lg overflow-hidden"
        style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', boxShadow: 'var(--tblr-shadow)' }}
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4" style={{ borderBottom: '1px solid var(--tblr-border)' }}>
          <div className="flex items-center gap-2">
            <IconRss size={18} style={{ color: 'var(--tblr-primary)' }} />
            <h3 className="text-base font-semibold" style={{ color: 'var(--tblr-text)' }}>{t('tender_rss_sources_title')}</h3>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={handlePollNow}
              disabled={polling}
              className="flex items-center gap-2 px-3 py-1.5 rounded-lg text-sm font-medium transition-colors disabled:opacity-60"
              style={{ background: 'var(--tblr-surface-2)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' }}
            >
              <IconRefresh size={16} className={polling ? 'animate-spin' : ''} />
              {t('tender_rss_poll_now')}
            </button>
            <button
              onClick={handleOpenCreateSource}
              className="press flex items-center gap-2 px-3 py-1.5 rounded-lg text-sm font-medium shadow-sm"
              style={{ background: 'var(--tblr-primary)', color: '#fff' }}
            >
              <IconPlus size={16} />
              {t('tender_rss_add_source')}
            </button>
          </div>
        </div>

        {sources.length === 0 ? (
          <div className="py-10 text-center text-sm" style={{ color: 'var(--tblr-muted)' }}>{t('tender_rss_no_sources')}</div>
        ) : (
          <>
            <div className="md:hidden">
              <MobileAccordionTable
                data={sources}
                keyField="id"
                columns={[
                  { label: t('tender_rss_source_name'), primary: true, render: (s: TenderRssSource) => (
                    <div>
                      <p className="font-medium text-sm">{s.name}</p>
                      <p className="text-[0.6875rem] truncate" style={{ color: 'var(--tblr-muted)' }}>
                        {s.source_type === 'boamp' || s.source_type === 'ted' ? `${t(`tender_rss_source_type_${s.source_type}`)} · ${describeSource(s, t)}` : s.url}
                      </p>
                    </div>
                  )},
                  { label: t('tender_rss_status'), render: (s: TenderRssSource) => s.enabled ? t('tender_rss_enabled') : t('tender_rss_disabled') },
                  { label: t('tender_rss_last_polled'), render: (s: TenderRssSource) => s.last_polled_at ? new Date(s.last_polled_at).toLocaleString('fr-FR') : t('tender_rss_never_polled') },
                ]}
                actions={(s: TenderRssSource) => (
                  <div className="flex gap-2">
                    <button onClick={() => handleOpenEditSource(s)} style={{ color: 'var(--tblr-primary)' }}><IconEdit size={16} /></button>
                    <button onClick={() => handleDeleteSource(s)} style={{ color: 'var(--tblr-danger)' }}><IconTrash size={16} /></button>
                  </div>
                )}
              />
            </div>
            <table className="w-full text-sm hidden md:table">
              <thead>
                <tr style={{ borderBottom: '1px solid var(--tblr-border)' }}>
                  <th className="text-left px-4 py-2 font-medium" style={{ color: 'var(--tblr-muted)' }}>{t('tender_rss_source_name')}</th>
                  <th className="text-left px-4 py-2 font-medium" style={{ color: 'var(--tblr-muted)' }}>{t('tender_rss_filters')}</th>
                  <th className="text-left px-4 py-2 font-medium" style={{ color: 'var(--tblr-muted)' }}>{t('tender_rss_status')}</th>
                  <th className="text-left px-4 py-2 font-medium" style={{ color: 'var(--tblr-muted)' }}>{t('tender_rss_last_polled')}</th>
                  <th className="px-4 py-2"></th>
                </tr>
              </thead>
              <tbody>
                {sources.map(s => (
                  <tr key={s.id} style={{ borderBottom: '1px solid var(--tblr-border)' }}>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <span
                          className="px-1.5 py-0.5 rounded text-[0.6875rem] font-semibold uppercase shrink-0"
                          style={{ background: 'var(--tblr-surface-2)', color: 'var(--tblr-muted)', border: '1px solid var(--tblr-border)' }}
                        >
                          {s.source_type === 'boamp' ? 'BOAMP' : s.source_type === 'ted' ? 'TED' : 'RSS'}
                        </span>
                        <p className="font-medium" style={{ color: 'var(--tblr-text)' }}>{s.name}</p>
                      </div>
                      <p className="text-xs truncate max-w-xs" style={{ color: 'var(--tblr-muted)' }}>
                        {describeSource(s, t)}
                      </p>
                      {s.last_error && (
                        <p className="text-xs flex items-center gap-1 mt-1" style={{ color: 'var(--tblr-danger)' }}>
                          <IconAlertTriangle size={12} /> {s.last_error}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs" style={{ color: 'var(--tblr-muted)' }}>
                      {s.include_keywords?.length ? `${t('tender_rss_include')}: ${s.include_keywords.join(', ')}` : t('tender_rss_no_filter')}
                      {s.exclude_keywords?.length ? ` — ${t('tender_rss_exclude')}: ${s.exclude_keywords.join(', ')}` : ''}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className="px-2 py-0.5 rounded-full text-xs font-medium"
                        style={{
                          background: s.enabled ? 'var(--tblr-success-lt)' : 'var(--tblr-surface-2)',
                          color: s.enabled ? 'var(--tblr-success)' : 'var(--tblr-muted)'
                        }}
                      >
                        {s.enabled ? t('tender_rss_enabled') : t('tender_rss_disabled')}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-xs" style={{ color: 'var(--tblr-muted)' }}>
                      {s.last_polled_at ? new Date(s.last_polled_at).toLocaleString('fr-FR') : t('tender_rss_never_polled')}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex justify-end gap-2">
                        <button onClick={() => handleOpenEditSource(s)} style={{ color: 'var(--tblr-primary)' }}><IconEdit size={16} /></button>
                        <button onClick={() => handleDeleteSource(s)} style={{ color: 'var(--tblr-danger)' }}><IconTrash size={16} /></button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </div>

      {/* Matches — master/detail */}
      <div className="flex flex-col lg:flex-row items-stretch lg:items-start gap-6">
        {/* Master list */}
        <div
          className="min-w-0 flex-1 rounded-lg overflow-hidden"
          style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', boxShadow: 'var(--tblr-shadow)' }}
        >
          <div className="flex flex-wrap items-center justify-between gap-3 p-4" style={{ borderBottom: '1px solid var(--tblr-border)' }}>
            <h3 className="text-base font-semibold" style={{ color: 'var(--tblr-text)' }}>{t('tender_rss_matches_title')} <span className="text-xs font-normal">· {t('tender_history')}</span></h3>
            <div className="relative w-full sm:w-64">
              <IconSearch className="absolute left-3 top-1/2 -translate-y-1/2" size={16} style={{ color: 'var(--tblr-muted)' }} />
              <input
                type="text"
                placeholder={t('tender_rss_search_placeholder')}
                className="w-full pl-9 pr-3 py-1.5 rounded-lg text-xs outline-none focus:ring-2 focus:ring-blue-500"
                style={{ background: 'var(--tblr-surface-2)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' }}
                value={searchQuery}
                maxLength={200} onChange={e => { setSearchQuery(e.target.value); setPage(1); }}
              />
            </div>
            <label className="flex items-center gap-2 text-xs" style={{ color: 'var(--tblr-muted)' }}>
              {t('tender_rss_page_size_label')}
              <select
                value={pageSize}
                onChange={e => { setPageSize(Number(e.target.value)); setPage(1); }}
                className="px-2 py-1 rounded-lg text-xs outline-none"
                style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' }}
              >
                <option value={50}>50</option>
                <option value={100}>100</option>
              </select>
              {t('tender_rss_page_size_suffix')}
            </label>
          </div>

          {selectedIds.size > 0 && (
            <div
              className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5"
              style={{ background: 'var(--tblr-surface-2)', borderBottom: '1px solid var(--tblr-border)' }}
            >
              <span className="text-xs font-medium" style={{ color: 'var(--tblr-text)' }}>
                {t('tender_rss_bulk_selected_count', { count: selectedIds.size })}
              </span>
              <button
                onClick={handleBulkDelete}
                disabled={isBulkDeleting}
                className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium disabled:opacity-60"
                style={{ background: 'var(--tblr-danger)', color: '#fff' }}
              >
                <IconTrash size={14} />
                {t('tender_rss_bulk_delete')}
              </button>
            </div>
          )}

          {pending ? (
            <div className="p-4 text-sm" role="status">{t('tender_rss_loading')}</div>
          ) : failed ? (
            <button className="p-4 text-sm" onClick={refreshMatches}>{t('tender_rss_load_error')} · {t('tender_retry')}</button>
          ) : !search && !matches.length ? (
            <div className="py-10 text-center text-sm" style={{ color: 'var(--tblr-muted)' }}>{t('tender_rss_no_matches')}</div>
          ) : matches.length === 0 ? (
            <div className="py-10 text-center text-sm" style={{ color: 'var(--tblr-muted)' }}>{t('tender_rss_no_search_results')}</div>
          ) : (
            <div>
              {pagination}
              <div className="flex items-center gap-3 px-4 py-2" style={{ borderBottom: '1px solid var(--tblr-border)' }}>
                <input
                  type="checkbox"
                  disabled={!pageIds.length}
                  checked={allPageSelected}
                  onChange={e => toggleSelectAllOnPage(e.target.checked)}
                  aria-label={allPageSelected ? t('tender_rss_deselect_all') : t('tender_rss_select_all')}
                />
                <span className="text-xs" style={{ color: 'var(--tblr-muted)' }}>
                  {allPageSelected ? t('tender_rss_deselect_all') : t('tender_rss_select_all')}
                </span>
              </div>
              {matches.map(m => (
                <div
                  key={m.id}
                  onClick={() => setSelectedMatchId(m.id)}
                  className="flex items-center gap-3 p-4 cursor-pointer transition-colors"
                  style={{
                    borderBottom: '1px solid var(--tblr-border)',
                    background: selectedMatchId === m.id ? 'var(--tblr-surface-2)' : undefined,
                  }}
                >
                  <input
                    type="checkbox"
                    disabled={!pageIds.includes(m.id)} checked={selectedIds.has(m.id)}
                    onClick={e => e.stopPropagation()}
                    onChange={e => toggleSelected(m.id, e.target.checked)}
                    className="shrink-0"
                  />
                  <div className="flex flex-1 min-w-0 flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="min-w-0" style={m.status === 'read' ? { opacity: 0.55 } : undefined}>
                      <div className="flex items-center gap-2 flex-wrap">
                        {m.status !== 'read' && <StatusBadge status={m.status} t={t} />}
                        {/* Annonce déjà lue : titre en gris et ligne atténuée, les nouvelles restent en pleine couleur. */}
                        <p className={`text-sm truncate ${m.status === 'read' ? 'font-normal' : 'font-medium'}`} style={{ color: m.status === 'read' ? 'var(--tblr-muted)' : 'var(--tblr-text)' }}>{m.title}</p>
                      </div>
                      <p className="text-xs mt-0.5" style={{ color: 'var(--tblr-muted)' }}>
                        {m.source_name || '---'}
                        {m.pub_date ? ` · ${new Date(m.pub_date).toLocaleDateString('fr-FR')}` : ''}
                        {m.ville_execution ? ` · ${m.ville_execution}` : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0" onClick={e => e.stopPropagation()}>
                      {m.link && (
                        <a href={m.link} target="_blank" rel="noopener noreferrer" title={t('tender_rss_open_source')} style={{ color: 'var(--tblr-muted)' }}>
                          <IconExternalLink size={16} />
                        </a>
                      )}
                      {m.status === 'new' && (
                        <button onClick={() => handleMarkRead(m)} title={t('tender_rss_mark_read')} style={{ color: 'var(--tblr-muted)' }}>
                          <IconCheck size={16} />
                        </button>
                      )}
                      {(m.status === 'new' || m.status === 'read') && <>
                        <button onClick={() => handleDismiss(m)} title={t('tender_rss_dismiss')} style={{ color: 'var(--tblr-muted)' }}>
                          <IconEyeOff size={16} />
                        </button>
                        <button
                          onClick={() => handleWatch(m)}
                          className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium"
                          style={{ background: 'var(--tblr-primary)', color: '#fff' }}
                        >
                          <IconEye size={14} />
                          {t('tender_rss_watch')}
                        </button>
                      </>}
                    </div>
                  </div>
                </div>
              ))}
              {pagination}
            </div>
          )}
        </div>

        {/* Detail panel — large screens only */}
        <div className="hidden lg:flex lg:flex-col gap-4 w-[380px] shrink-0 self-start sticky top-[calc(var(--tblr-navbar-h)+1rem)] max-h-[calc(100dvh-var(--tblr-navbar-h)-2rem)]">
        <div
          className="flex flex-col min-h-0 rounded-lg overflow-hidden"
          style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', boxShadow: 'var(--tblr-shadow)' }}
        >
          {selectedMatch ? (
            <>
              <div className="flex items-center justify-between px-4 py-3 border-b shrink-0" style={{ borderColor: 'var(--tblr-border)' }}>
                <h3 className="font-semibold text-sm truncate pr-2" style={{ color: 'var(--tblr-text)' }}>{selectedMatch.title}</h3>
                <button onClick={() => setSelectedMatchId(null)} className="rounded p-1 hover:bg-[var(--tblr-surface-2)] transition-colors shrink-0"><IconX size={16} style={{ color: 'var(--tblr-muted)' }} /></button>
              </div>
              <div className="overflow-y-auto p-4 flex-1">
                <MatchDetailContent match={selectedMatch} t={t} />
              </div>
              <InboxDetailActions match={selectedMatch} onMarkRead={handleMarkRead} onDismiss={handleDismiss} onWatch={handleWatch} t={t} />
            </>
          ) : (
            <div className="flex flex-col items-center justify-center gap-2 p-10 text-center flex-1" style={{ color: 'var(--tblr-muted)' }}>
              <IconInbox size={28} className="opacity-40" />
              <p className="text-sm">{t('tender_rss_select_hint')}</p>
            </div>
          )}
        </div>
        {selectedMatch && (
          <Suspense fallback={null}>
            <MatchLocationMap location={selectedMatch.ville_execution} />
          </Suspense>
        )}
        </div>
      </div>

      {/* Detail — mobile/small-screen bottom sheet */}
      {selectedMatch && (
        <div className="lg:hidden fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4" style={{ background: 'rgba(0,0,0,0.5)' }}>
          <div className="w-full sm:max-w-lg rounded-t-2xl sm:rounded-xl shadow-2xl overflow-hidden max-h-[88dvh] flex flex-col" style={{ background: 'var(--tblr-surface)' }}>
            <div className="flex items-center justify-between px-5 py-4 border-b shrink-0" style={{ borderColor: 'var(--tblr-border)' }}>
              <h3 className="font-semibold text-base truncate pr-2" style={{ color: 'var(--tblr-text)' }}>{selectedMatch.title}</h3>
              <button onClick={() => setSelectedMatchId(null)} className="rounded p-1 hover:bg-[var(--tblr-surface-2)] transition-colors shrink-0"><IconX size={18} style={{ color: 'var(--tblr-muted)' }} /></button>
            </div>
            <div className="overflow-y-auto p-5 flex-1">
              <MatchDetailContent match={selectedMatch} t={t} />
            </div>
            <InboxDetailActions match={selectedMatch} onMarkRead={handleMarkRead} onDismiss={handleDismiss} onWatch={handleWatch} t={t} />
          </div>
        </div>
      )}

      {/* Source create/edit modal */}
      <AnimatePresence>
        {isSourceModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
            <motion.div
              ref={launchOriginRef}
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.9 }}
              className="rounded-lg shadow-xl w-full max-w-md overflow-hidden flex flex-col max-h-[90dvh]"
              style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)' }}
            >
              <div className="p-6 flex items-center justify-between shrink-0" style={{ borderBottom: '1px solid var(--tblr-border)' }}>
                <h3 className="text-xl font-bold" style={{ color: 'var(--tblr-text)' }}>
                  {editingSource ? t('tender_rss_edit_source_title') : t('tender_rss_create_source_title')}
                </h3>
                <button onClick={() => setIsSourceModalOpen(false)} style={{ color: 'var(--tblr-muted)' }}>
                  <IconX size={20} />
                </button>
              </div>
              <form onSubmit={handleSaveSource} className="flex flex-col min-h-0 flex-1">
                <div className="p-6 space-y-4 overflow-y-auto flex-1">
                <div>
                  <label className="block text-sm font-medium mb-1" style={{ color: 'var(--tblr-text)' }}>{t('tender_rss_source_type')}</label>
                  <select
                    className="w-full px-3 py-2 rounded-lg outline-none focus:ring-2 focus:ring-blue-500"
                    style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' }}
                    value={sourceForm.sourceType}
                    disabled={!!editingSource}
                    onChange={e => { setSourceForm({ ...sourceForm, sourceType: e.target.value as TenderSourceType }); setConnectorPreview(null); }}
                  >
                    <option value="rss">{t('tender_rss_source_type_rss')}</option>
                    {(boampEnabled || sourceForm.sourceType === 'boamp') && (
                      <option value="boamp">{t('tender_rss_source_type_boamp')}</option>
                    )}
                    {(tedEnabled || sourceForm.sourceType === 'ted') && (
                      <option value="ted">{t('tender_rss_source_type_ted')}</option>
                    )}
                  </select>
                  {!boampEnabled && (
                    <p className="text-xs mt-1" style={{ color: 'var(--tblr-muted)' }}>{t('tender_rss_boamp_disabled_hint')}</p>
                  )}
                  {!tedEnabled && (
                    <p className="text-xs mt-1" style={{ color: 'var(--tblr-muted)' }}>{t('tender_rss_ted_disabled_hint')}</p>
                  )}
                </div>
                <div>
                  <label className="block text-sm font-medium mb-1" style={{ color: 'var(--tblr-text)' }}>{t('tender_rss_source_name')}</label>
                  <input
                    required
                    className="w-full px-3 py-2 rounded-lg outline-none focus:ring-2 focus:ring-blue-500"
                    style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' }}
                    value={sourceForm.name}
                    onChange={e => setSourceForm({ ...sourceForm, name: e.target.value })}
                  />
                </div>
                {sourceForm.sourceType === 'rss' ? (
                  <div>
                    <label className="block text-sm font-medium mb-1" style={{ color: 'var(--tblr-text)' }}>{t('tender_rss_source_url')}</label>
                    <input
                      required
                      type="url"
                      placeholder="https://www.exemple.fr/flux-avis-marches.rss"
                      className="w-full px-3 py-2 rounded-lg outline-none focus:ring-2 focus:ring-blue-500"
                      style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' }}
                      value={sourceForm.url}
                      onChange={e => setSourceForm({ ...sourceForm, url: e.target.value })}
                    />
                  </div>
                ) : sourceForm.sourceType === 'boamp' ? (
                  <div className="space-y-4 rounded-lg p-3" style={{ background: 'var(--tblr-surface-2)', border: '1px solid var(--tblr-border)' }}>
                    <p className="text-xs" style={{ color: 'var(--tblr-muted)' }}>{t('tender_rss_boamp_intro')}</p>
                    <div>
                      <label className="block text-sm font-medium mb-1" style={{ color: 'var(--tblr-text)' }}>{t('tender_rss_boamp_departements')}</label>
                      <div className="flex gap-2">
                        <input
                          placeholder={t('tender_rss_boamp_departements_placeholder')}
                          className="flex-1 px-3 py-2 rounded-lg outline-none focus:ring-2 focus:ring-blue-500"
                          style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' }}
                          value={sourceForm.boampDepartementsText}
                          onChange={e => setSourceForm({ ...sourceForm, boampDepartementsText: e.target.value })}
                        />
                        <select
                          aria-label={t('tender_rss_region_label')}
                          className="px-2 py-2 rounded-lg text-xs outline-none focus:ring-2 focus:ring-blue-500 shrink-0 max-w-[11rem]"
                          style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' }}
                          value={regionIdForDepartements(parseDepartements(sourceForm.boampDepartementsText))}
                          onChange={e => {
                            const region = FRENCH_REGIONS.find(r => r.id === e.target.value);
                            setSourceForm({ ...sourceForm, boampDepartementsText: region ? region.departements.join(', ') : '' });
                          }}
                        >
                          <option value="">{t('tender_rss_region_all')}</option>
                          {FRENCH_REGIONS.map(r => <option key={r.id} value={r.id}>{r.label}</option>)}
                        </select>
                      </div>
                      <p className="text-xs mt-1" style={{ color: 'var(--tblr-muted)' }}>{t('tender_rss_boamp_departements_hint')}</p>
                    </div>
                    <div>
                      <label className="block text-sm font-medium mb-1" style={{ color: 'var(--tblr-text)' }}>{t('tender_rss_boamp_types_marche')}</label>
                      <div className="flex flex-wrap gap-4">
                        {BOAMP_TYPES.map(type => (
                          <label key={type} className="flex items-center gap-2 text-sm" style={{ color: 'var(--tblr-text)' }}>
                            <input type="checkbox" checked={sourceForm.boampTypesMarche.includes(type)} onChange={() => toggleBoampType(type)} />
                            {t(`tender_rss_boamp_type_${type.toLowerCase()}`)}
                          </label>
                        ))}
                      </div>
                      <p className="text-xs mt-1" style={{ color: 'var(--tblr-muted)' }}>{t('tender_rss_boamp_types_hint')}</p>
                    </div>
                    <label className="flex items-center gap-2 text-sm" style={{ color: 'var(--tblr-text)' }}>
                      <input
                        type="checkbox"
                        checked={sourceForm.boampAvisInitiaux}
                        onChange={e => setSourceForm({ ...sourceForm, boampAvisInitiaux: e.target.checked })}
                      />
                      {t('tender_rss_boamp_avis_initiaux')}
                    </label>
                    <div>
                      <label className="block text-sm font-medium mb-1" style={{ color: 'var(--tblr-text)' }}>{t('tender_rss_boamp_jours_recents')}</label>
                      <input
                        type="number"
                        min={1}
                        max={90}
                        className="w-32 px-3 py-2 rounded-lg outline-none focus:ring-2 focus:ring-blue-500"
                        style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' }}
                        value={sourceForm.boampJoursRecents}
                        onChange={e => setSourceForm({ ...sourceForm, boampJoursRecents: Math.min(90, Math.max(1, parseInt(e.target.value, 10) || 7)) })}
                      />
                    </div>
                    <div className="space-y-2">
                      <button
                        type="button"
                        onClick={() => handleTestConnector('boamp')}
                        disabled={isTestingConnector || !boampEnabled}
                        className="flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium disabled:opacity-60"
                        style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' }}
                      >
                        <IconRefresh size={14} className={isTestingConnector ? 'animate-spin' : ''} />
                        {isTestingConnector ? t('tender_rss_boamp_testing') : t('tender_rss_boamp_test')}
                      </button>
                      {connectorPreview && (
                        <div className="text-xs space-y-1" style={{ color: 'var(--tblr-text)' }}>
                          <p className="font-medium">{t('tender_rss_boamp_test_result', { count: connectorPreview.count, days: connectorPreview.jours_recents })}</p>
                          {connectorPreview.degraded && <p style={{ color: 'var(--tblr-warning)' }}>{t('tender_rss_boamp_test_degraded')}</p>}
                          {connectorPreview.sample.map((s, i) => (
                            <p key={i} className="truncate" style={{ color: 'var(--tblr-muted)' }}>
                              · {s.title}{s.pouvoir_adjudicateur ? ` — ${s.pouvoir_adjudicateur}` : ''}{s.date_limite_reponse ? ` (${new Date(s.date_limite_reponse).toLocaleDateString('fr-FR')})` : ''}
                            </p>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="space-y-4 rounded-lg p-3" style={{ background: 'var(--tblr-surface-2)', border: '1px solid var(--tblr-border)' }}>
                    <p className="text-xs" style={{ color: 'var(--tblr-muted)' }}>{t('tender_rss_ted_intro')}</p>
                    <div>
                      <label className="block text-sm font-medium mb-1" style={{ color: 'var(--tblr-text)' }}>{t('tender_rss_ted_pays')}</label>
                      <input
                        placeholder={t('tender_rss_ted_pays_placeholder')}
                        className="w-full px-3 py-2 rounded-lg outline-none focus:ring-2 focus:ring-blue-500"
                        style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' }}
                        value={sourceForm.tedPaysText}
                        onChange={e => setSourceForm({ ...sourceForm, tedPaysText: e.target.value })}
                      />
                      <p className="text-xs mt-1" style={{ color: 'var(--tblr-muted)' }}>{t('tender_rss_ted_pays_hint')}</p>
                    </div>
                    <div>
                      <label className="block text-sm font-medium mb-1" style={{ color: 'var(--tblr-text)' }}>{t('tender_rss_ted_nuts')}</label>
                      <div className="flex gap-2">
                        <input
                          placeholder={t('tender_rss_ted_nuts_placeholder')}
                          className="flex-1 px-3 py-2 rounded-lg outline-none focus:ring-2 focus:ring-blue-500"
                          style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' }}
                          value={sourceForm.tedNutsText}
                          onChange={e => setSourceForm({ ...sourceForm, tedNutsText: e.target.value })}
                        />
                        <select
                          aria-label={t('tender_rss_region_label')}
                          className="px-2 py-2 rounded-lg text-xs outline-none focus:ring-2 focus:ring-blue-500 shrink-0 max-w-[11rem]"
                          style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' }}
                          value={regionIdForNuts(parseNuts(sourceForm.tedNutsText))}
                          onChange={e => {
                            const region = FRENCH_REGIONS.find(r => r.id === e.target.value);
                            setSourceForm({ ...sourceForm, tedNutsText: region ? region.nuts : '' });
                          }}
                        >
                          <option value="">{t('tender_rss_region_all')}</option>
                          {FRENCH_REGIONS.map(r => <option key={r.id} value={r.id}>{r.label}</option>)}
                        </select>
                      </div>
                      <p className="text-xs mt-1" style={{ color: 'var(--tblr-muted)' }}>{t('tender_rss_ted_nuts_hint')}</p>
                    </div>
                    <div>
                      <label className="block text-sm font-medium mb-1" style={{ color: 'var(--tblr-text)' }}>{t('tender_rss_ted_cpv')}</label>
                      <div className="flex gap-2">
                        <input
                          placeholder={t('tender_rss_ted_cpv_placeholder')}
                          className="flex-1 px-3 py-2 rounded-lg outline-none focus:ring-2 focus:ring-blue-500"
                          style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' }}
                          value={sourceForm.tedCpvText}
                          onChange={e => setSourceForm({ ...sourceForm, tedCpvText: e.target.value })}
                        />
                        <button
                          type="button"
                          onClick={() => setSourceForm({ ...sourceForm, tedCpvText: TED_CPV_ARCHITECTURE.join(', ') })}
                          className="px-3 py-2 rounded-lg text-xs font-medium shrink-0"
                          style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' }}
                        >
                          {t('tender_rss_ted_preset_cpv_archi')}
                        </button>
                      </div>
                      <p className="text-xs mt-1" style={{ color: 'var(--tblr-muted)' }}>{t('tender_rss_ted_cpv_hint')}</p>
                    </div>
                    <label className="flex items-center gap-2 text-sm" style={{ color: 'var(--tblr-text)' }}>
                      <input
                        type="checkbox"
                        checked={sourceForm.tedAvisInitiaux}
                        onChange={e => setSourceForm({ ...sourceForm, tedAvisInitiaux: e.target.checked })}
                      />
                      {t('tender_rss_ted_avis_initiaux')}
                    </label>
                    <div>
                      <label className="block text-sm font-medium mb-1" style={{ color: 'var(--tblr-text)' }}>{t('tender_rss_boamp_jours_recents')}</label>
                      <input
                        type="number"
                        min={1}
                        max={90}
                        className="w-32 px-3 py-2 rounded-lg outline-none focus:ring-2 focus:ring-blue-500"
                        style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' }}
                        value={sourceForm.tedJoursRecents}
                        onChange={e => setSourceForm({ ...sourceForm, tedJoursRecents: Math.min(90, Math.max(1, parseInt(e.target.value, 10) || 7)) })}
                      />
                    </div>
                    <div className="space-y-2">
                      <button
                        type="button"
                        onClick={() => handleTestConnector('ted')}
                        disabled={isTestingConnector || !tedEnabled}
                        className="flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium disabled:opacity-60"
                        style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' }}
                      >
                        <IconRefresh size={14} className={isTestingConnector ? 'animate-spin' : ''} />
                        {isTestingConnector ? t('tender_rss_boamp_testing') : t('tender_rss_boamp_test')}
                      </button>
                      {connectorPreview && (
                        <div className="text-xs space-y-1" style={{ color: 'var(--tblr-text)' }}>
                          <p className="font-medium">{t('tender_rss_boamp_test_result', { count: connectorPreview.count, days: connectorPreview.jours_recents })}</p>
                          {connectorPreview.degraded && <p style={{ color: 'var(--tblr-warning)' }}>{t('tender_rss_ted_test_degraded')}</p>}
                          {connectorPreview.sample.map((s, i) => (
                            <p key={i} className="truncate" style={{ color: 'var(--tblr-muted)' }}>
                              · {s.title}{s.pouvoir_adjudicateur ? ` — ${s.pouvoir_adjudicateur}` : ''}{s.date_limite_reponse ? ` (${new Date(s.date_limite_reponse).toLocaleDateString('fr-FR')})` : ''}
                            </p>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}
                <div>
                  <label className="block text-sm font-medium mb-1" style={{ color: 'var(--tblr-text)' }}>{t('tender_rss_include_keywords_label')}</label>
                  <input
                    placeholder={t('tender_rss_keywords_placeholder')}
                    className="w-full px-3 py-2 rounded-lg outline-none focus:ring-2 focus:ring-blue-500"
                    style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' }}
                    value={sourceForm.includeKeywordsText}
                    onChange={e => setSourceForm({ ...sourceForm, includeKeywordsText: e.target.value })}
                  />
                  <p className="text-xs mt-1" style={{ color: 'var(--tblr-muted)' }}>{t('tender_rss_include_keywords_hint')}</p>
                </div>
                <div>
                  <label className="block text-sm font-medium mb-1" style={{ color: 'var(--tblr-text)' }}>{t('tender_rss_exclude_keywords_label')}</label>
                  <input
                    placeholder={t('tender_rss_keywords_placeholder')}
                    className="w-full px-3 py-2 rounded-lg outline-none focus:ring-2 focus:ring-blue-500"
                    style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' }}
                    value={sourceForm.excludeKeywordsText}
                    onChange={e => setSourceForm({ ...sourceForm, excludeKeywordsText: e.target.value })}
                  />
                </div>
                <label className="flex items-center gap-2 text-sm" style={{ color: 'var(--tblr-text)' }}>
                  <input
                    type="checkbox"
                    checked={sourceForm.enabled}
                    onChange={e => setSourceForm({ ...sourceForm, enabled: e.target.checked })}
                  />
                  {t('tender_rss_enabled')}
                </label>
                </div>
                <div className="flex justify-end gap-2 px-6 py-4 shrink-0" style={{ borderTop: '1px solid var(--tblr-border)' }}>
                  <button
                    type="button"
                    onClick={() => setIsSourceModalOpen(false)}
                    className="px-4 py-2 rounded-md font-medium text-sm"
                    style={{ background: 'var(--tblr-surface-2)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' }}
                  >
                    {t('btn_cancel')}
                  </button>
                  <button
                    type="submit"
                    disabled={isSaving}
                    className="press px-4 py-2 rounded-md font-medium text-sm shadow-sm disabled:opacity-60"
                    style={{ background: 'var(--tblr-primary)', color: '#fff' }}
                  >
                    {t('save')}
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <Toast toast={toast} />
    </div>
  );
}

// ── Detail panel footer actions — shared between the desktop sidebar and the mobile bottom sheet ──
function InboxDetailActions({
  match, onMarkRead, onDismiss, onWatch, t,
}: {
  match: TenderRssMatch;
  onMarkRead: (match: TenderRssMatch) => void;
  onDismiss: (match: TenderRssMatch) => void;
  onWatch: (match: TenderRssMatch) => void;
  t: TFn;
}) {
  if (match.status !== 'new' && match.status !== 'read') return null;
  return (
    <div className="flex items-center justify-end gap-2 px-4 py-3 border-t shrink-0" style={{ borderColor: 'var(--tblr-border)' }}>
      {match.status === 'new' && (
        <button
          onClick={() => onMarkRead(match)}
          className="flex items-center gap-1.5 px-3 py-1.5 text-xs rounded border transition-colors hover:bg-[var(--tblr-surface-2)]"
          style={{ borderColor: 'var(--tblr-border)', color: 'var(--tblr-text)' }}
        >
          <IconCheck size={13} /> {t('tender_rss_mark_read')}
        </button>
      )}
      <button
        onClick={() => onDismiss(match)}
        className="flex items-center gap-1.5 px-3 py-1.5 text-xs rounded border transition-colors hover:bg-red-50 dark:hover:bg-red-900/20"
        style={{ borderColor: 'var(--tblr-border)', color: 'var(--tblr-danger)' }}
      >
        <IconEyeOff size={13} /> {t('tender_rss_dismiss')}
      </button>
      <button
        onClick={() => onWatch(match)}
        className="flex items-center gap-1.5 px-3 py-1.5 text-xs rounded font-medium"
        style={{ background: 'var(--tblr-primary)', color: '#fff' }}
      >
        <IconEye size={13} /> {t('tender_rss_watch')}
      </button>
    </div>
  );
}
