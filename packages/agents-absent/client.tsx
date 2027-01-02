// Remplaçant des écrans d'agents quand le module privé n'est pas installé (voir server.ts, même dossier).
import type { Project } from '@/src/types';
import type { VisaEtat } from '@/src/lib/visaSuivi';
import React from 'react';
import { useTranslation } from 'react-i18next';

/** Faux : les entrées de menu des agents ne sont pas affichées. */
export const agentsAvailable: boolean = false;

export interface ChatThread {
  id: string; agentId: string; agentName: string | null;
  messages: any[]; pending: any; error: string | null; draft: string; docs: any[]; unread: 'reply' | 'failed' | null;
}
interface AgentChatValue {
  openChat: (agentId?: string, draftMessage?: string, documents?: { id: string; name: string }[], projectId?: string, options?: { newDiscussion?: boolean }) => void;
  closeChat: () => void;
  refreshCopilotSuggestions: () => void;
}
const inert: AgentChatValue = { openChat: () => {}, closeChat: () => {}, refreshCopilotSuggestions: () => {} };
const noThreads: { threads: ReadonlyMap<string, ChatThread>; balance: number | null } = { threads: new Map(), balance: null };

export function AgentChatProvider({ children }: { children: React.ReactNode }) { return <>{children}</>; }
export function useAgentChat(): AgentChatValue { return inert; }
export function useChatThreads() { return noThreads; }
export function discussionPath(_agentId: string, _conversationId: string): string { return '/'; }

/** Fenêtre de revue de projet : sans le module, l'application n'affiche pas le bouton qui l'ouvre. */
export function ProjectReviewDialog(_props: {
  projectId: string; phase: string; canEdit: boolean; isAdmin?: boolean; project?: Partial<Project>; members?: { id: string; name: string }[]; onClose: () => void;
  onOpenTab?: (tab: 'DIAG' | 'CT' | 'CSPS' | 'PRO' | 'ACT' | 'DET', articleId?: string) => void;
}) { return null; }

/** Aide au visa : sans le module, la fiche n'affiche pas le bouton qui l'ouvre. */
export function VisaCheckDialog(_props: {
  projectId: string; lineId: string; canEdit: boolean; observations: string; etat: VisaEtat;
  onUse: (value: { observations: string; etat: VisaEtat }) => void; onClose: () => void;
}) { return null; }

function AgentsAbsent() {
  const { t } = useTranslation();
  return (
    <div className="card p-6">
      <h1 className="text-lg font-semibold">{t('agents_absent_title')}</h1>
      <p className="mt-2 text-sm" style={{ color: 'var(--tblr-muted)' }}>{t('agents_absent_hint')}</p>
    </div>
  );
}
export const Agents = AgentsAbsent;
export const AgentChatPage = AgentsAbsent;
export const AgentConfig = AgentsAbsent;
export const AgentAlerts = AgentsAbsent;
export const AgentLearning = AgentsAbsent;
export const AgentHistory = AgentsAbsent;
