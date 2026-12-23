import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '@/src/lib/api';
import {
  activeThreadIds, beginRead, receiveThread, setBalance, useChatThreads, useViewedThread,
  type ChatMessage, type ChatThread,
} from './chatThreads.js';

interface ConversationResponse { conversation: { id: string; agent_id?: string }; messages: ChatMessage[] }

/**
 * Discussion affichée par un écran de chat : `conversationId` quand la personne en a choisi une,
 * sinon la discussion courante de l'agent. Ouvrir une discussion en fait la discussion courante,
 * pour que la page et le panneau flottant se suivent.
 */
export function useAgentThread(agentId: string | null | undefined, conversationId: string | null, enabled = true): {
  thread: ChatThread | null;
  loading: boolean;
  loadError: boolean;
  reload: () => void;
} {
  const { threads } = useChatThreads();
  const [attempt, setAttempt] = useState(0);
  const target = `${agentId ?? ''}|${conversationId ?? ''}|${attempt}`;
  // Résultat rattaché à la demande : une lecture tardive ne s'affiche jamais à la place d'une autre.
  const [opened, setOpened] = useState<{ target: string; id: string | null; failed: boolean } | null>(null);

  useEffect(() => {
    // Écran refermé : la discussion courante a pu changer ailleurs, on repart d'une lecture à la réouverture.
    if (!agentId || !enabled) { setOpened(null); return; }
    let cancelled = false;
    const readFrom = beginRead();
    const read = async (): Promise<ConversationResponse> => {
      if (!conversationId) return apiFetch(`/api/agents/${encodeURIComponent(agentId)}/conversation`);
      const path = `/api/agent-conversations/${encodeURIComponent(conversationId)}`;
      await apiFetch(`${path}/resume`, { method: 'POST', body: JSON.stringify({ active_ids: activeThreadIds() }) });
      return apiFetch(path);
    };
    read().then(data => {
      receiveThread(data.conversation.id, data.conversation.agent_id ?? agentId, data.messages ?? [], readFrom);
      if (!cancelled) setOpened({ target, id: data.conversation.id, failed: false });
    }).catch(() => {
      // Jamais « aucun message » sur une lecture échouée : l'écran propose de réessayer.
      if (!cancelled) setOpened({ target, id: null, failed: true });
    });
    apiFetch('/api/agents/token-balance')
      .then((balance: any) => { if (!cancelled) setBalance(balance?.balance_eur_cents ?? balance?.balance ?? null); })
      .catch(() => { /* le solde est indicatif */ });
    return () => { cancelled = true; };
  }, [agentId, conversationId, enabled, target]);

  const settled = opened?.target === target ? opened : null;
  // Une discussion déjà en mémoire s'affiche tout de suite, le temps de sa relecture.
  const thread = threads.get(settled?.id ?? conversationId ?? '') ?? null;
  const visible = settled?.failed ? null : thread;
  useViewedThread(enabled ? visible?.id ?? null : null);

  const reload = useCallback(() => setAttempt(n => n + 1), []);
  return { thread: visible, loading: enabled && !!agentId && !settled && !visible, loadError: !!settled?.failed, reload };
}
