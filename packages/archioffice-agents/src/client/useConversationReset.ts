import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { apiFetch } from '@/src/lib/api';
import { activeThreadIds } from './chatThreads.js';

/** Archive la discussion courante de l'agent : la prochaine lecture en ouvre une vierge. */
export async function startNewConversation(agentId: string, keepIds: string[] = []): Promise<void> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    await apiFetch(`/api/agents/${encodeURIComponent(agentId)}/conversation/new`, {
      method: 'POST', body: JSON.stringify({ active_ids: [...new Set([...activeThreadIds(), ...keepIds])] }), signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

/** « Nouvelle discussion » : la précédente rejoint l'historique, où elle reste ouverte et peut continuer
 *  à recevoir la réponse de l'agent. Rien n'étant supprimé, aucune confirmation n'est demandée. Les deux
 *  surfaces de chat gardent leur fil affiché tant que le serveur n'a pas confirmé. */
export function useConversationReset(agentId: string | null | undefined, blocked: boolean,
  onStarted: () => void, onError: (message: string) => void) {
  const { t } = useTranslation();
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const currentAgent = useRef(agentId);
  currentAgent.current = agentId;
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const resetConversation = async () => {
    if (!agentId || blocked || lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      await startNewConversation(agentId);
      if (mounted.current && currentAgent.current === agentId) onStarted();
    } catch {
      if (mounted.current && currentAgent.current === agentId) onError(t('agent_chat_clear_failed'));
    } finally {
      lock.current = false;
      if (mounted.current) setBusy(false);
    }
  };
  return { resetConversation, resetBusy: busy };
}
