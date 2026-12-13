import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { IconArrowLeft, IconHistory, IconSearch, IconTrash, IconPlayerPlay, IconFolder } from '@tabler/icons-react';
import { apiFetch } from '@/src/lib/api';
import { useConfirmDialog } from '@/src/components/ui/ConfirmDialog';
import { useUser } from '@/src/UserContext';

interface HistoryRow {
  id: string;
  agent_id: string;
  agent_name: string | null;
  agent_role_title: string | null;
  project_id: string | null;
  project_name: string | null;
  project_code: string | null;
  title: string | null;
  message_count: number;
  last_message_preview: string | null;
  archived: boolean;
  updated_at: string;
}

interface ProjectOption { id: string; name: string; project_code?: string | null }
interface AgentOption { id: string; name: string }
interface HistoryMessage { id: string; role: 'user' | 'assistant'; content: string; created_at: string }

const NO_PROJECT = 'none';
// Durées proposées ; une valeur déjà enregistrée hors de cette liste reste affichée telle quelle.
const RETENTION_CHOICES = [30, 90, 180, 365, 730, 1095];
const surface = { background: 'var(--tblr-surface)', borderColor: 'var(--tblr-border)' };

function formatDate(value: string): string {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
}

function projectLabel(p: { name: string | null; project_code?: string | null }): string {
  return [p.project_code, p.name].filter(Boolean).join(' · ');
}

/**
 * Historique des échanges de la personne avec les agents, classé par affaire.
 * Lecture seule par défaut ; « Reprendre » rouvre une discussion archivée dans le chat.
 */
export default function AgentHistory() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { confirm, dialog } = useConfirmDialog();
  const [rows, setRows] = useState<HistoryRow[]>([]);
  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [agents, setAgents] = useState<AgentOption[]>([]);
  const [projectFilter, setProjectFilter] = useState('');
  const [agentFilter, setAgentFilter] = useState('');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [actionError, setActionError] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const { currentUser } = useUser() as any;
  const isAdmin = currentUser?.system_role === 'admin';
  // undefined = pas encore lu (ou lecture échouée : aucune information affichée plutôt qu'une valeur inventée).
  const [retention, setRetention] = useState<number | null | undefined>(undefined);
  const [retentionSaving, setRetentionSaving] = useState(false);
  const [transcripts, setTranscripts] = useState<Record<string, HistoryMessage[] | 'error'>>({});

  // Recherche différée : une requête par pause de frappe, pas par touche.
  useEffect(() => {
    const timer = setTimeout(() => setQuery(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    apiFetch('/api/projects').then((p: any) => setProjects(Array.isArray(p) ? p : [])).catch(() => setProjects([]));
    apiFetch('/api/settings')
      .then((s: any) => setRetention(typeof s?.agentHistoryRetentionDays === 'number' ? s.agentHistoryRetentionDays : null))
      .catch(() => setRetention(undefined));
    apiFetch('/api/agents').then((a: any) => setAgents(Array.isArray(a) ? a.filter((x: any) => x.tenant_id) : [])).catch(() => setAgents([]));
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(false);
    try {
      const params = new URLSearchParams();
      if (projectFilter) params.set('project_id', projectFilter);
      if (agentFilter) params.set('agent_id', agentFilter);
      if (query) params.set('q', query);
      const data = await apiFetch(`/api/agent-conversations${params.toString() ? `?${params}` : ''}`);
      setRows(Array.isArray(data) ? data : []);
    } catch {
      // Jamais « aucune discussion » sur une lecture échouée : un message et « Réessayer ».
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, [projectFilter, agentFilter, query]);

  useEffect(() => { void load(); }, [load]);

  const run = async (action: () => Promise<unknown>) => {
    setActionError('');
    try { await action(); await load(); } catch { setActionError(t('agent_history_action_failed')); }
  };

  const toggle = async (row: HistoryRow) => {
    if (openId === row.id) { setOpenId(null); return; }
    setOpenId(row.id);
    if (transcripts[row.id] && transcripts[row.id] !== 'error') return;
    try {
      const data: any = await apiFetch(`/api/agent-conversations/${encodeURIComponent(row.id)}`);
      setTranscripts(prev => ({ ...prev, [row.id]: data?.messages || [] }));
    } catch {
      setTranscripts(prev => ({ ...prev, [row.id]: 'error' }));
    }
  };

  const resume = async (row: HistoryRow) => {
    setActionError('');
    try {
      await apiFetch(`/api/agent-conversations/${encodeURIComponent(row.id)}/resume`, { method: 'POST' });
      navigate(`/agents/${row.agent_id}/chat`);
    } catch { setActionError(t('agent_history_action_failed')); }
  };

  const classify = (row: HistoryRow, projectId: string) => run(() =>
    apiFetch(`/api/agent-conversations/${encodeURIComponent(row.id)}`, {
      method: 'PATCH', body: JSON.stringify({ project_id: projectId || null }),
    }));

  const remove = async (row: HistoryRow) => {
    const accepted = await confirm({
      title: t('agent_history_delete_title'), message: t('agent_history_delete_description'),
      confirmLabel: t('agent_history_delete'), cancelLabel: t('projectdetail_dialog_cancel'), tone: 'danger',
    });
    if (!accepted) return;
    await run(() => apiFetch(`/api/agent-conversations/${encodeURIComponent(row.id)}`, { method: 'DELETE' }));
  };

  const changeRetention = async (raw: string) => {
    const days = raw === '' ? null : Number(raw);
    if (days !== null) {
      // Une durée réduite supprime pour de bon des discussions déjà archivées, à la prochaine purge.
      const accepted = await confirm({
        title: t('agent_history_retention_confirm_title'),
        message: t('agent_history_retention_confirm_description', { days }),
        confirmLabel: t('agent_history_retention_confirm'), cancelLabel: t('projectdetail_dialog_cancel'), tone: 'danger',
      });
      if (!accepted) return;
    }
    setRetentionSaving(true);
    setActionError('');
    try {
      await apiFetch('/api/settings', { method: 'PUT', body: JSON.stringify({ agentHistoryRetentionDays: days }) });
      setRetention(days);
    } catch { setActionError(t('agent_history_action_failed')); }
    finally { setRetentionSaving(false); }
  };

  // Regroupement par affaire (« Sans affaire » en dernier), les plus récents d'abord à l'intérieur.
  const groups = useMemo(() => {
    const byKey = new Map<string, { key: string; label: string; rows: HistoryRow[] }>();
    for (const r of rows) {
      const key = r.project_id || NO_PROJECT;
      if (!byKey.has(key)) byKey.set(key, { key, label: r.project_id ? projectLabel({ name: r.project_name, project_code: r.project_code }) || r.project_id : t('agent_history_no_project'), rows: [] });
      byKey.get(key)!.rows.push(r);
    }
    return [...byKey.values()].sort((a, b) => (a.key === NO_PROJECT ? 1 : b.key === NO_PROJECT ? -1 : a.label.localeCompare(b.label, 'fr')));
  }, [rows, t]);

  return (
    <div className="max-w-4xl mx-auto p-4 sm:p-6 space-y-5">
      {dialog}
      <div className="flex items-center gap-3">
        <Link to="/agents" className="p-2 rounded-lg border" style={surface} aria-label={t('agents') as string}>
          <IconArrowLeft size={16} style={{ color: 'var(--tblr-text)' }} />
        </Link>
        <div className="flex-1 min-w-0">
          <h1 className="font-semibold text-[18px] flex items-center gap-2" style={{ color: 'var(--tblr-text)' }}>
            <IconHistory size={18} /> {t('agent_history_title')}
          </h1>
          <p className="text-[12px]" style={{ color: 'var(--tblr-muted)' }}>{t('agent_history_subtitle')}</p>
        </div>
      </div>

      {retention !== undefined && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 rounded-lg border text-[12px]" style={surface}>
          <span style={{ color: 'var(--tblr-muted)' }}>
            {retention === null ? t('agent_history_retention_none') : t('agent_history_retention_days', { days: retention })}
          </span>
          {isAdmin && (
            <label className="flex items-center gap-2" style={{ color: 'var(--tblr-text)' }}>
              {t('agent_history_retention_label')}
              <select
                value={retention === null ? '' : String(retention)} disabled={retentionSaving}
                onChange={e => void changeRetention(e.target.value)} className="tblr-input text-[12px]"
              >
                <option value="">{t('agent_history_retention_unlimited')}</option>
                {[...new Set([...RETENTION_CHOICES, ...(retention ? [retention] : [])])].sort((a, b) => a - b).map(d => (
                  <option key={d} value={d}>{t('agent_history_retention_option', { days: d })}</option>
                ))}
              </select>
            </label>
          )}
        </div>
      )}

      <div className="flex flex-col sm:flex-row gap-2">
        <label className="relative flex-1">
          <IconSearch size={14} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--tblr-muted)' }} />
          <input
            type="search" value={search} onChange={e => setSearch(e.target.value)}
            placeholder={t('agent_history_search') as string} aria-label={t('agent_history_search') as string}
            className="tblr-input w-full pl-9"
          />
        </label>
        <select value={projectFilter} onChange={e => setProjectFilter(e.target.value)} className="tblr-input sm:w-56" aria-label={t('agent_history_all_projects') as string}>
          <option value="">{t('agent_history_all_projects')}</option>
          <option value={NO_PROJECT}>{t('agent_history_no_project')}</option>
          {projects.map(p => <option key={p.id} value={p.id}>{projectLabel(p)}</option>)}
        </select>
        <select value={agentFilter} onChange={e => setAgentFilter(e.target.value)} className="tblr-input sm:w-44" aria-label={t('agent_history_all_agents') as string}>
          <option value="">{t('agent_history_all_agents')}</option>
          {agents.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
      </div>

      {actionError && (
        <div role="alert" className="p-3 rounded-lg text-[12px]" style={{ background: 'rgba(201,42,42,0.06)', border: '1px solid #ffc9c9', color: '#c92a2a' }}>{actionError}</div>
      )}

      {loading ? (
        <div className="flex justify-center py-12">
          <div className="w-7 h-7 border-2 border-t-transparent rounded-full animate-spin" style={{ borderColor: 'var(--tblr-primary) transparent transparent transparent' }} />
        </div>
      ) : loadError ? (
        <div role="alert" className="p-4 rounded-lg border text-[13px] flex items-center justify-between gap-3" style={surface}>
          <span style={{ color: 'var(--tblr-text)' }}>{t('agent_history_load_failed')}</span>
          <button onClick={() => void load()} className="btn btn-outline-primary btn-sm">{t('agent_history_retry')}</button>
        </div>
      ) : groups.length === 0 ? (
        <p className="text-[13px] py-8 text-center" style={{ color: 'var(--tblr-muted)' }}>{t('agent_history_empty')}</p>
      ) : (
        groups.map(group => (
          <section key={group.key} className="space-y-2" aria-label={group.label}>
            <h2 className="flex items-center gap-2 text-[13px] font-semibold" style={{ color: 'var(--tblr-text)' }}>
              <IconFolder size={14} style={{ color: 'var(--tblr-muted)' }} /> {group.label}
              <span className="text-[11px] font-normal" style={{ color: 'var(--tblr-muted)' }}>({group.rows.length})</span>
            </h2>
            {group.rows.map(row => {
              const transcript = transcripts[row.id];
              const opened = openId === row.id;
              return (
                <article key={row.id} className="p-3 rounded-lg border" style={surface}>
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                    <button type="button" onClick={() => void toggle(row)} className="min-w-0 text-left" aria-expanded={opened}>
                      <div className="text-[13px] font-medium truncate" style={{ color: 'var(--tblr-text)' }}>{row.title || '—'}</div>
                      <div className="text-[11px] mt-0.5" style={{ color: 'var(--tblr-muted)' }}>
                        {row.agent_name ?? '—'} · {formatDate(row.updated_at)} · {t('agent_history_messages', { count: row.message_count })}
                        {!row.archived && <> · <strong>{t('agent_history_current')}</strong></>}
                      </div>
                      {row.last_message_preview && !opened && (
                        <p className="text-[12px] mt-1 line-clamp-2" style={{ color: 'var(--tblr-muted)' }}>{row.last_message_preview}</p>
                      )}
                    </button>
                    <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                      <select
                        value={row.project_id || ''} onChange={e => void classify(row, e.target.value)}
                        className="tblr-input text-[12px] max-w-[11rem]" aria-label={t('agent_history_classify') as string} title={t('agent_history_classify') as string}
                      >
                        <option value="">{t('agent_history_no_project')}</option>
                        {projects.map(p => <option key={p.id} value={p.id}>{projectLabel(p)}</option>)}
                      </select>
                      <button onClick={() => void resume(row)} className="btn btn-outline-primary btn-sm inline-flex items-center gap-1">
                        <IconPlayerPlay size={13} /> {t('agent_history_resume')}
                      </button>
                      <button onClick={() => void remove(row)} className="btn btn-outline-danger btn-sm" title={t('agent_history_delete') as string} aria-label={t('agent_history_delete') as string}>
                        <IconTrash size={13} />
                      </button>
                    </div>
                  </div>
                  {opened && (
                    <div className="mt-3 pt-3 border-t space-y-2" style={{ borderColor: 'var(--tblr-border)' }}>
                      {transcript === undefined && <p className="text-[12px]" style={{ color: 'var(--tblr-muted)' }}>…</p>}
                      {transcript === 'error' && <p role="alert" className="text-[12px]" style={{ color: '#c92a2a' }}>{t('agent_history_load_failed')}</p>}
                      {Array.isArray(transcript) && transcript.map(m => (
                        <div key={m.id}>
                          <div className="text-[11px] font-medium" style={{ color: 'var(--tblr-muted)' }}>
                            {m.role === 'user' ? t('agent_history_you') : row.agent_name ?? '—'} · {formatDate(m.created_at)}
                          </div>
                          <p className="text-[13px] whitespace-pre-wrap" style={{ color: 'var(--tblr-text)' }}>{m.content}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </article>
              );
            })}
          </section>
        ))
      )}
    </div>
  );
}
