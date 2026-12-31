// Remplaçant utilisé quand le module d'agents (dépôt privé ArchiOffice-Agents) n'est pas installé dans
// packages/archioffice-agents. ArchiOffice démarre alors normalement, sans route ni tâche d'agent.
// Les signatures doivent suivre celles du module : `npm run lint` le vérifie dans les deux cas.
import type { Express } from 'express';

export interface McpAgency { id: string; name: string | null; slug: string | null; role: string | null; roleLabel: string | null }
export interface McpAgencyDirectory {
  list(userId: string): Promise<McpAgency[]>;
  find(userId: string, tenantId: string): Promise<McpAgency | null>;
  exists(tenantId: string): Promise<boolean>;
}
type ResolvedToken = { userId: string; tenantId: string | null; agencyState: 'selected' | 'not_selected' | 'access_lost' };

const absent = (): never => { throw new Error("Le module d'agents n'est pas installé sur cette instance."); };

export function registerAgentRoutes(app: Express, ..._deps: any[]): void {
  // Les écrans du cœur demandent la liste des agents : vide plutôt qu'une erreur.
  app.get('/api/agents', (_req, res) => { res.json([]); });
}
export function registerAgentScheduleRoutes(..._args: any[]): void {}
export function registerMcpOAuthRoutes(..._args: any[]): void {}
export function registerMcpEndpoint(..._args: any[]): void {}
export function setMcpUploadUrlIssuer(_issuer: (request: any) => Promise<any>): void {}
export function setMcpAgencyDirectory(_directory: McpAgencyDirectory): void {}
export function registerProjectReviewRoutes(..._args: any[]): void {}
/** Appelée après chaque passage de phase réussi. */
export async function onProjectPhaseChanged(..._args: any[]): Promise<void> {}
/** Données confirmées de la revue, pour la rédaction du CCTP. Sans le module : rien à transmettre. */
export async function projectReviewBrief(..._args: any[]): Promise<{ text: string; items: string[] } | null> { return null; }
/** Notes vérifiées, pour la rédaction des notices réglementaires. */
export async function projectNoticeBrief(..._args: any[]): Promise<string | null> { return null; }
export function startProjectReviewDrafts(..._args: any[]): () => void { return () => {}; }
export function startAgentScheduler(..._args: any[]): () => void { return () => {}; }
/** Aucun jeton MCP n'est valable sans le module qui les délivre. */
export async function resolveMcpAccessToken(..._args: any[]): Promise<ResolvedToken | null> { return null; }
export async function executeMailTool(..._args: any[]): Promise<any> { return absent(); }
export async function buildAgentContext(..._args: any[]): Promise<any> { return absent(); }
export function buildAgentSystemPrompt(..._args: any[]): string { return absent(); }
