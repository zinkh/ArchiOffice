import { useCallback, useEffect, useMemo, useState } from 'react';
import { useChatThreads, type ChatThread } from './chatThreads.js';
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

/** Ce qu'une discussion a de particulier : l'agent y travaille, ou une issue y attend d'être lue. */
function ThreadState({ thread }: { thread: ChatThread | undefined }) {
  const { t } = useTranslation();
  if (thread?.pending) {
    return (
      <span className="flex items-center gap-1.5 text-[0.6875rem] font-medium" style={{ color: 'var(--tblr-primary)' }}>
        <span aria-hidden="true" className="w-2.5 h-2.5 shrink-0 border-2 rounded-full animate-spin" style={{ borderColor: 'var(--tblr-primary) transparent transparent transparent' }} />
        {t('agent_thread_working')}
      </span>
    );
  }
  if (!thread?.unread) return null;
  const color = thread.unread === 'failed' ? 'var(--tblr-danger)' : 'var(--tblr-primary)';
  return (
    <span className="flex items-center gap-1.5 text-[0.6875rem] font-semibold" style={{ color }}>
      <span aria-hidden="true" className="w-2 h-2 shrink-0 rounded-full" style={{ background: color }} />
      {t(thread.unread === 'failed' ? 'agent_thread_failed' : 'agent_thread_new_reply')}
    </span>
  );
}

/**
 * Les discussions de la personne avec tous les agents, regroupées par date : colonne de gauche de la
 * page de chat, ou liste déroulée dans le panneau flottant (`variant="panel"`). Cliquer sur une ligne
 * l'ouvre ; les autres continuent, et la ligne dit laquelle attend une réponse ou vient d'en recevoir une.
 */
export function AgentHistorySidebar({ currentConversationId, onOpen, variant = 'column' }: {
  currentConversationId: string | null;
  onOpen: (agentId: string, conversationId: string) => void;
  variant?: 'column' | 'panel';
}) {
  const { t } = useTranslation();
  const { threads } = useChatThreads();
  const [rows, setRows] = useState<SidebarRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');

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

  // Relue quand un échange se termine, dans n'importe quelle discussion.
  const exchanges = [...threads.values()].reduce((total, thread) => total + thread.messages.length, 0);
  useEffect(() => { void load(); }, [load, exchanges]);

  // Une discussion dont la première question vient de partir n'est pas encore dans la liste lue.
  const allRows = useMemo(() => {
    if (query) return rows;
    const listed = new Set(rows.map(row => row.id));
    const starting = [...threads.values()].filter(thread => thread.pending && !listed.has(thread.id)).map((thread): SidebarRow => ({
      id: thread.id, agent_id: thread.agentId, agent_name: thread.agentName,
      project_name: null, project_code: null, title: thread.pending!.message.content, last_message_preview: null,
      archived: false, updated_at: new Date(thread.pending!.startedAt).toISOString(),
    }));
    return [...starting, ...rows];
  }, [rows, threads, query]);

  const groups = useMemo(() => {
    const now = Date.now();
    const byBucket = new Map<Bucket, SidebarRow[]>();
    for (const row of allRows) {
      const bucket = bucketOf(row.updated_at, now);
      byBucket.set(bucket, [...(byBucket.get(bucket) ?? []), row]);
    }
    return BUCKETS.filter(b => byBucket.has(b)).map(b => ({ bucket: b, rows: byBucket.get(b)! }));
  }, [allRows]);

  return (
    <aside
      className={variant === 'panel' ? 'flex flex-col flex-1 min-h-0' : 'hidden lg:flex flex-col w-72 shrink-0 border-r min-h-0'}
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
                const active = row.id === currentConversationId;
                const label = row.title || row.last_message_preview || t('agent_history_untitled');
                return (
                  <li key={row.id}>
                    <button
                      onClick={() => { if (!active || variant === 'panel') onOpen(row.agent_id, row.id); }}
                      aria-current={active ? 'true' : undefined}
                      className="w-full text-left rounded-lg px-2 py-1.5 transition-colors hover:bg-[var(--tblr-surface-2)]"
                      style={active ? { background: 'var(--tblr-surface-2)' } : undefined}
                    >
                      <span className="block text-[0.8125rem] truncate" style={{ color: 'var(--tblr-text)', fontWeight: active ? 600 : 400 }}>{label}</span>
                      <span className="block text-[0.6875rem] truncate" style={{ color: 'var(--tblr-muted)' }}>
                        {[row.agent_name, row.project_code || row.project_name].filter(Boolean).join(' · ')}
                      </span>
                      <ThreadState thread={threads.get(row.id)} />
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
