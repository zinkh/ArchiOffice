import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { IconHistory, IconSearch } from '@tabler/icons-react';
import { apiFetch } from '@/src/lib/api';

interface SidebarRow {
  id: string;
  agent_id: string;
  agent_name: string | null;
  project_name: string | null;
  project_code: string | null;
  title: string | null;
  last_message_preview: string | null;
  archived: boolean;
  updated_at: string;
}

type Bucket = 'today' | 'yesterday' | 'week' | 'older';
const BUCKETS: Bucket[] = ['today', 'yesterday', 'week', 'older'];
const DAY_MS = 24 * 60 * 60 * 1000;

/** Rangement par ancienneté, comme la liste des conversations de Claude Desktop. */
function bucketOf(value: string, now: number): Bucket {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return 'older';
  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);
  const diff = startOfToday.getTime() - d.getTime();
  if (diff <= 0) return 'today';
  if (diff <= DAY_MS) return 'yesterday';
  if (diff <= 7 * DAY_MS) return 'week';
  return 'older';
}

/**
 * Colonne de gauche de la page de chat : les discussions de la personne avec tous les agents,
 * regroupées par date. Cliquer sur une ligne la rouvre (une archive devient la discussion en cours).
 * `refreshKey` change quand la discussion affichée bouge (message envoyé, nouvelle discussion).
 */
export function AgentHistorySidebar({ currentAgentId, refreshKey, onOpen }: {
  currentAgentId: string;
  refreshKey: number;
  /** Appelé après la reprise d'une archive : le chat doit relire la discussion de cet agent. */
  onOpen: (agentId: string, wasCurrentAgent: boolean) => void;
}) {
  const { t } = useTranslation();
  const [rows, setRows] = useState<SidebarRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [actionError, setActionError] = useState(false);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => setQuery(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);

  const load = useCallback(async () => {
    setLoadError(false);
    try {
      const params = new URLSearchParams();
      if (query) params.set('q', query);
      const data = await apiFetch(`/api/agent-conversations${params.toString() ? `?${params}` : ''}`);
      setRows(Array.isArray(data) ? data : []);
    } catch {
      // Jamais « aucune discussion » sur une lecture échouée.
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, [query]);

  useEffect(() => { void load(); }, [load, refreshKey]);

  const open = async (row: SidebarRow) => {
    if (busyId) return;
    setActionError(false);
    // La discussion en cours de cet agent est déjà affichée : rien à reprendre.
    if (!row.archived && row.agent_id === currentAgentId) return;
    setBusyId(row.id);
    try {
      if (row.archived) await apiFetch(`/api/agent-conversations/${encodeURIComponent(row.id)}/resume`, { method: 'POST' });
      onOpen(row.agent_id, row.agent_id === currentAgentId);
      void load();
    } catch {
      setActionError(true);
    } finally {
      setBusyId(null);
    }
  };

  const groups = useMemo(() => {
    const now = Date.now();
    const byBucket = new Map<Bucket, SidebarRow[]>();
    for (const row of rows) {
      const bucket = bucketOf(row.updated_at, now);
      byBucket.set(bucket, [...(byBucket.get(bucket) ?? []), row]);
    }
    return BUCKETS.filter(b => byBucket.has(b)).map(b => ({ bucket: b, rows: byBucket.get(b)! }));
  }, [rows]);

  return (
    <aside
      className="hidden lg:flex flex-col w-72 shrink-0 border-r min-h-0"
      style={{ borderColor: 'var(--tblr-border)', background: 'var(--tblr-surface)' }}
      aria-label={t('agent_history_title') as string}
    >
      <div className="shrink-0 flex items-center justify-between gap-2 px-3 py-2.5 border-b" style={{ borderColor: 'var(--tblr-border)' }}>
        <span className="flex items-center gap-1.5 text-[0.8125rem] font-semibold" style={{ color: 'var(--tblr-text)' }}>
          <IconHistory size={15} /> {t('agent_history_title')}
        </span>
        <Link to="/agents/historique" className="text-[0.75rem] hover:underline" style={{ color: 'var(--tblr-primary)' }}>
          {t('agent_history_sidebar_manage')}
        </Link>
      </div>
      <div className="shrink-0 p-2">
        <label className="relative block">
          <IconSearch size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2" style={{ color: 'var(--tblr-muted)' }} />
          <input
            value={search} onChange={e => setSearch(e.target.value)}
            placeholder={t('agent_history_search') as string} aria-label={t('agent_history_search') as string}
            className="tblr-input w-full pl-8 text-[0.8125rem]"
          />
        </label>
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto px-2 pb-3">
        {loadError && (
          <div role="alert" className="text-[0.75rem] p-2 flex flex-col gap-2" style={{ color: 'var(--tblr-text)' }}>
            {t('agent_history_load_failed')}
            <button onClick={() => void load()} className="btn btn-outline-primary btn-sm self-start">{t('agent_history_retry')}</button>
          </div>
        )}
        {actionError && <p role="alert" className="text-[0.75rem] p-2" style={{ color: '#c92a2a' }}>{t('agent_history_action_failed')}</p>}
        {!loadError && !loading && groups.length === 0 && (
          <p className="text-[0.75rem] p-2" style={{ color: 'var(--tblr-muted)' }}>{t('agent_history_sidebar_empty')}</p>
        )}
        {groups.map(group => (
          <section key={group.bucket} className="mb-2">
            <h3 className="px-2 pt-2 pb-1 text-[0.6875rem] font-semibold uppercase tracking-wide" style={{ color: 'var(--tblr-muted)' }}>
              {t(`agent_history_bucket_${group.bucket}`)}
            </h3>
            <ul className="flex flex-col gap-0.5">
              {group.rows.map(row => {
                const active = !row.archived && row.agent_id === currentAgentId;
                const label = row.title || row.last_message_preview || t('agent_history_untitled');
                return (
                  <li key={row.id}>
                    <button
                      onClick={() => void open(row)}
                      disabled={busyId === row.id}
                      aria-current={active ? 'true' : undefined}
                      className="w-full text-left rounded-lg px-2 py-1.5 transition-colors hover:bg-[var(--tblr-surface-2)] disabled:opacity-60"
                      style={active ? { background: 'var(--tblr-surface-2)' } : undefined}
                    >
                      <span className="block text-[0.8125rem] truncate" style={{ color: 'var(--tblr-text)', fontWeight: active ? 600 : 400 }}>{label}</span>
                      <span className="block text-[0.6875rem] truncate" style={{ color: 'var(--tblr-muted)' }}>
                        {[row.agent_name, row.project_code || row.project_name].filter(Boolean).join(' · ')}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
    </aside>
  );
}
