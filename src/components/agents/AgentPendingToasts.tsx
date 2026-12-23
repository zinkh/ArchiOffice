// Toasts des agents : jaillissent du badge « Agents » (bas à droite) quand une proposition
// arrive, avec Valider / Rejeter sans quitter l'écran. Valider crée la tâche par la route
// d'approbation existante (mêmes contrôles que l'écran des missions), rien d'autre.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AnimatePresence, motion } from 'motion/react';
import { IconRobot, IconX, IconCheck, IconPencil } from '@tabler/icons-react';
import { useChatThreads, discussionPath, type ChatThread } from '@zinkh/archioffice-agents/client';
import { apiFetch } from '../../lib/api';
import { useAgentPending } from '../../hooks/useAgentPending';
import { useAgentChanges } from '../../hooks/useAgentChanges';
import { planToasts, type AgentChange, type PendingMission } from '../../lib/agentPending';
import { readLastSummaryAt, removePending, writeLastSummaryAt, refreshPending } from '../../lib/agentPendingStore';
import { refreshChanges, revertChange, validateChange } from '../../lib/agentChangesStore';

const CHANGES_SUMMARY_KEY = 'archioffice:agentChanges:lastSummaryAt';

type ToastItem =
  | { key: string; type: 'mission'; mission: PendingMission }
  | { key: string; type: 'change'; change: AgentChange }
  | { key: string; type: 'reply'; thread: ChatThread }
  | { key: string; type: 'summary'; count: number; scope: 'missions' | 'changes' }
  | { key: string; type: 'group'; count: number; scope: 'missions' | 'changes' }
  | { key: string; type: 'result'; message: string; failed: boolean };

const AUTO_DISMISS_MS: Record<ToastItem['type'], number> = { mission: 25_000, change: 25_000, reply: 15_000, summary: 9_000, group: 9_000, result: 5_000 };
const MAX_STACK = 4;

function formatDue(date: string | null): string | null {
  if (!date) return null;
  const parsed = new Date(date + 'T00:00:00');
  return Number.isNaN(parsed.getTime()) ? null : parsed.toLocaleDateString('fr-FR');
}

export default function AgentPendingToasts() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const pending = useAgentPending();
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const changes = useAgentChanges();
  const previousIds = useRef<Set<string> | null>(null);
  const previousChangeIds = useRef<Set<string> | null>(null);

  const push = useCallback((incoming: ToastItem[]) => {
    setToasts(current => [...incoming, ...current].slice(0, MAX_STACK));
  }, []);
  const dismiss = useCallback((key: string) => {
    setToasts(current => current.filter(toast => toast.key !== key));
  }, []);

  // Une lecture du serveur → au plus une annonce (la règle est dans planToasts, testée).
  useEffect(() => {
    if (!pending.loaded) return;
    const now = Date.now();
    const plan = planToasts({
      previousIds: previousIds.current, items: pending.items, count: pending.count,
      lastSummaryAt: readLastSummaryAt(), now,
    });
    previousIds.current = new Set(pending.items.map(item => item.id));
    if (plan.kind === 'summary') { writeLastSummaryAt(now); push([{ key: `summary-${now}`, type: 'summary', count: plan.count, scope: 'missions' }]); }
    else if (plan.kind === 'group') push([{ key: `group-${now}`, type: 'group', count: plan.count, scope: 'missions' }]);
    else if (plan.kind === 'items') push(plan.items.map(mission => ({ key: `mission-${mission.id}`, type: 'mission' as const, mission })));
  }, [pending, push]);

  // Même règle pour les modifications faites par les agents dans le CCTP ou le DPGF.
  useEffect(() => {
    if (!changes.loaded) return;
    const now = Date.now();
    const plan = planToasts({
      previousIds: previousChangeIds.current, items: changes.items, count: changes.count,
      lastSummaryAt: readLastSummaryAt(CHANGES_SUMMARY_KEY), now,
    });
    previousChangeIds.current = new Set(changes.items.map(item => item.id));
    if (plan.kind === 'summary') { writeLastSummaryAt(now, CHANGES_SUMMARY_KEY); push([{ key: `csummary-${now}`, type: 'summary', count: plan.count, scope: 'changes' }]); }
    else if (plan.kind === 'group') push([{ key: `cgroup-${now}`, type: 'group', count: plan.count, scope: 'changes' }]);
    else if (plan.kind === 'items') push(plan.items.map(change => ({ key: `change-${change.id}`, type: 'change' as const, change })));
  }, [changes, push]);

  // Réponse arrivée dans une discussion qui n'est affichée nulle part. Lue entre-temps, l'annonce se retire.
  const { threads } = useChatThreads();
  const announcedThreads = useRef<Set<string>>(new Set());
  useEffect(() => {
    const unread = [...threads.values()].filter(thread => thread.unread);
    const unreadIds = new Set(unread.map(thread => thread.id));
    const fresh = unread.filter(thread => !announcedThreads.current.has(thread.id));
    announcedThreads.current = unreadIds;
    setToasts(current => current.some(toast => toast.type === 'reply' && !unreadIds.has(toast.thread.id))
      ? current.filter(toast => toast.type !== 'reply' || unreadIds.has(toast.thread.id)) : current);
    if (fresh.length > 0) push(fresh.map(thread => ({ key: `reply-${thread.id}`, type: 'reply' as const, thread })));
  }, [threads, push]);

  const actChange = useCallback(async (change: AgentChange, kind: 'validate' | 'revert') => {
    try {
      await (kind === 'validate' ? validateChange(change.id) : revertChange(change.id));
      setToasts(current => current.filter(toast => toast.key !== `change-${change.id}`));
      push([{ key: `result-c-${change.id}`, type: 'result', failed: false,
        message: t(kind === 'validate' ? 'agent_change_validated' : 'agent_change_reverted') as string }]);
    } catch (error: any) {
      push([{ key: `result-c-${change.id}-${Date.now()}`, type: 'result', failed: true,
        message: t('agent_pending_error', { message: error?.message || '' }) as string }]);
      void refreshChanges();
    }
  }, [push, t]);

  const act = useCallback(async (mission: PendingMission, kind: 'approve-task' | 'cancel') => {
    const key = `mission-${mission.id}`;
    try {
      await apiFetch(`/api/agent-missions/${encodeURIComponent(mission.id)}/${kind}`, { method: 'POST' });
      removePending(mission.id);
      setToasts(current => current.filter(toast => toast.key !== key));
      push([{ key: `result-${mission.id}`, type: 'result', failed: false,
        message: t(kind === 'approve-task' ? 'agent_pending_created' : 'agent_pending_rejected') as string }]);
    } catch (error: any) {
      // Déjà traitée ailleurs (409) ou autre erreur : on le dit, puis on resynchronise.
      push([{ key: `result-${mission.id}-${Date.now()}`, type: 'result', failed: true,
        message: t('agent_pending_error', { message: error?.message || '' }) as string }]);
      void refreshPending();
    }
  }, [push, t]);

  return (
    <div
      role="region"
      aria-label={t('agent_pending_page_title') as string}
      className="fixed z-[60] right-3 bottom-20 md:right-6 md:bottom-[5.25rem] flex flex-col-reverse gap-2 w-[min(22rem,calc(100vw-1.5rem))] pointer-events-none"
    >
      <AnimatePresence initial={false}>
        {toasts.map(toast => (
          <ToastCard
            key={toast.key}
            toast={toast}
            onDismiss={() => dismiss(toast.key)}
            onApprove={toast.type === 'mission' ? () => act(toast.mission, 'approve-task')
              : toast.type === 'change' ? () => actChange(toast.change, 'validate') : undefined}
            onReject={toast.type === 'mission' ? () => act(toast.mission, 'cancel')
              : toast.type === 'change' && toast.change.revertible ? () => actChange(toast.change, 'revert') : undefined}
            onView={() => {
              dismiss(toast.key);
              if (toast.type === 'reply') navigate(discussionPath(toast.thread.agentId, toast.thread.id));
              else if (toast.type === 'change') navigate(`/projects/${encodeURIComponent(toast.change.project_id)}?tab=PRO`);
              else navigate(toast.type === 'mission' ? `/agents/missions?mission=${encodeURIComponent(toast.mission.id)}` : toast.type === 'summary' && toast.scope === 'changes' ? '/projects' : '/agents/missions');
            }}
          />
        ))}
      </AnimatePresence>
    </div>
  );
}

function ToastCard({ toast, onDismiss, onApprove, onReject, onView }: {
  toast: ToastItem;
  onDismiss: () => void;
  onApprove?: () => Promise<void>;
  onReject?: () => Promise<void>;
  onView: () => void;
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState<'approve' | 'reject' | null>(null);
  const [hovered, setHovered] = useState(false);

  // Le toast se retire seul, sauf pendant une action ou quand la souris est dessus.
  useEffect(() => {
    if (busy || hovered) return;
    const timer = setTimeout(onDismiss, AUTO_DISMISS_MS[toast.type]);
    return () => clearTimeout(timer);
  }, [busy, hovered, onDismiss, toast.type]);

  const run = async (kind: 'approve' | 'reject', action?: () => Promise<void>) => {
    if (!action || busy) return;
    setBusy(kind);
    try { await action(); } finally { setBusy(null); }
  };

  const title = (() => {
    switch (toast.type) {
      case 'mission': return toast.mission.agent_name
        ? t('agent_pending_toast_title_agent', { agent: toast.mission.agent_name })
        : t('agent_pending_toast_title');
      case 'change': return t('agent_change_toast_title', { project: toast.change.project_name || (t('agent_change_unknown_project') as string) });
      case 'reply': return t(toast.thread.unread === 'failed' ? 'agent_reply_toast_failed' : 'agent_reply_toast_title',
        { agent: toast.thread.agentName || (t('agent_reply_toast_agent') as string) });
      case 'summary': return t(toast.scope === 'changes' ? 'agent_change_toast_summary' : 'agent_pending_toast_summary', { count: toast.count });
      case 'group': return t(toast.scope === 'changes' ? 'agent_change_toast_group' : 'agent_pending_toast_group', { count: toast.count });
      case 'result': return toast.message;
    }
  })();

  const mission = toast.type === 'mission' ? toast.mission : null;
  const due = mission ? formatDue(mission.task_due_date) : null;
  const change = toast.type === 'change' ? toast.change : null;
  // La question posée, pour reconnaître la discussion : la dernière envoyée, ou celle rendue au brouillon après un échec.
  const question = toast.type !== 'reply' ? null : toast.thread.unread === 'failed' ? toast.thread.draft
    : [...toast.thread.messages].reverse().find(message => message.role === 'user')?.content ?? null;

  return (
    <motion.div
      layout
      // Jaillit du badge : petite, repoussée vers le coin bas droit, puis déployée.
      initial={{ opacity: 0, scale: 0.4, x: 28, y: 48 }}
      animate={{ opacity: 1, scale: 1, x: 0, y: 0 }}
      exit={{ opacity: 0, scale: 0.85, y: 12 }}
      style={{ transformOrigin: 'bottom right', background: 'var(--tblr-surface)',
        border: `1px solid ${toast.type === 'result' && toast.failed ? 'var(--tblr-danger)' : 'var(--tblr-border)'}`,
        boxShadow: '0 4px 16px rgba(0,0,0,.12)' }}
      className="pointer-events-auto rounded-lg p-3"
      role="status"
      aria-live="polite"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <div className="flex items-start gap-2">
        <span className="shrink-0 mt-0.5" style={{ color: toast.type === 'result' ? (toast.failed ? 'var(--tblr-danger)' : 'var(--tblr-success)') : 'var(--tblr-primary)' }} aria-hidden="true">
          {toast.type === 'result' && !toast.failed ? <IconCheck size={16} /> : toast.type === 'change' ? <IconPencil size={16} /> : <IconRobot size={16} />}
        </span>
        <div className="flex-1 min-w-0">
          <p className="text-[0.8125rem] font-semibold" style={{ color: 'var(--tblr-text)' }}>{title}</p>
          {change && (
            <p className="text-[0.8125rem] mt-0.5 break-words" style={{ color: 'var(--tblr-text)' }}>{change.summary}</p>
          )}
          {question && (
            <p className="text-[0.8125rem] mt-0.5 line-clamp-2 break-words" style={{ color: 'var(--tblr-text)' }}>{question}</p>
          )}
          {mission && (
            <>
              <p className="text-[0.8125rem] mt-0.5 break-words" style={{ color: 'var(--tblr-text)' }}>
                {mission.task_title || mission.instruction}
              </p>
              {due && <p className="text-[0.75rem] mt-0.5" style={{ color: 'var(--tblr-muted)' }}>{t('agent_pending_due', { date: due })}</p>}
            </>
          )}
        </div>
        <button type="button" onClick={onDismiss} className="btn btn-ghost !px-1.5 !py-1 shrink-0" aria-label={t('agent_pending_dismiss') as string}>
          <IconX size={14} />
        </button>
      </div>
      {toast.type !== 'result' && (
        <div className="flex flex-wrap items-center gap-2 mt-2.5">
          {onApprove && (
            <button type="button" className="btn btn-primary disabled:opacity-60" disabled={!!busy} onClick={() => void run('approve', onApprove)}>
              {change ? t('agent_change_keep') : t('agent_pending_validate')}
            </button>
          )}
          {onReject && (
            <button type="button" className="btn btn-secondary disabled:opacity-60" disabled={!!busy} onClick={() => void run('reject', onReject)}>
              {change ? t('agent_change_undo') : t('agent_pending_reject')}
            </button>
          )}
          <button type="button" className="btn btn-ghost" disabled={!!busy} onClick={onView}>
            {t(toast.type === 'reply' ? 'agent_reply_toast_open' : 'agent_pending_view')}
          </button>
        </div>
      )}
    </motion.div>
  );
}
