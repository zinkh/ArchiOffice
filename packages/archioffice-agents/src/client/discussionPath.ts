/** Paramètre d'adresse de la page de chat : la discussion à afficher. */
export const DISCUSSION_PARAM = 'discussion';

export function discussionPath(agentId: string, conversationId: string): string {
  return `/agents/${encodeURIComponent(agentId)}/chat?${DISCUSSION_PARAM}=${encodeURIComponent(conversationId)}`;
}
