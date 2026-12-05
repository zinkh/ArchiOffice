// Missions d'agents en attente de validation : types partagés et règle d'annonce du toast.
// Pur et sans effet de bord : la mémorisation (localStorage) et le réseau sont dans
// `agentPendingStore.ts`, ce qui permet de tester la règle sans navigateur.

export interface PendingMission {
  id: string;
  agent_id: string | null;
  agent_name: string | null;
  project_id: string | null;
  instruction: string;
  task_title: string | null;
  task_priority: string | null;
  task_due_date: string | null;
  created_at: string;
}

export interface PendingSnapshot {
  count: number;
  truncated: boolean;
  items: PendingMission[];
  /** Faux tant que la première lecture n'a pas abouti : le badge n'affiche alors rien plutôt qu'un 0 trompeur. */
  loaded: boolean;
}

export const EMPTY_PENDING: PendingSnapshot = { count: 0, truncated: false, items: [], loaded: false };

/** Relecture du serveur : une fois par minute tant que l'onglet est visible. */
export const PENDING_POLL_MS = 60_000;
/** Au-delà, les nouvelles missions sont regroupées dans un seul toast. */
export const MAX_INDIVIDUAL_TOASTS = 3;
/** Rappel de synthèse à l'ouverture de l'application : au plus une fois par période. */
export const SUMMARY_COOLDOWN_MS = 8 * 60 * 60 * 1000;

/** Modification faite par un agent dans le CCTP ou le DPGF, à valider ou à annuler. */
export interface AgentChange {
  id: string;
  project_id: string;
  project_name: string;
  resource: 'cctp' | 'dpgf';
  action: string;
  summary: string;
  created_at: string;
  /** Faux quand l'état d'avant n'a pas été conservé : on peut valider, pas annuler. */
  revertible: boolean;
}

export interface ChangesSnapshot {
  count: number;
  truncated: boolean;
  items: AgentChange[];
  loaded: boolean;
}

export const EMPTY_CHANGES: ChangesSnapshot = { count: 0, truncated: false, items: [], loaded: false };

export type ToastPlan<T extends { id: string } = PendingMission> =
  | { kind: 'none' }
  | { kind: 'summary'; count: number }
  | { kind: 'items'; items: T[] }
  | { kind: 'group'; count: number };

/**
 * Que montrer après une lecture du serveur ?
 *
 * - Première lecture de la session : jamais un toast par mission (60 missions
 *   anciennes noieraient l'écran). Une seule synthèse, et pas plus d'une par
 *   `SUMMARY_COOLDOWN_MS`, sinon chaque rechargement de page la rejouerait.
 * - Lectures suivantes : un toast par mission arrivée depuis la lecture précédente,
 *   regroupées au-delà de `MAX_INDIVIDUAL_TOASTS`.
 */
export function planToasts<T extends { id: string } = PendingMission>(args: {
  previousIds: ReadonlySet<string> | null;
  items: readonly T[];
  count: number;
  lastSummaryAt: number | null;
  now: number;
}): ToastPlan<T> {
  const { previousIds, items, count, lastSummaryAt, now } = args;
  if (count <= 0) return { kind: 'none' };

  if (previousIds === null) {
    const recentlyShown = lastSummaryAt !== null && now - lastSummaryAt < SUMMARY_COOLDOWN_MS;
    return recentlyShown ? { kind: 'none' } : { kind: 'summary', count };
  }

  const fresh = items.filter(item => !previousIds.has(item.id));
  if (fresh.length === 0) return { kind: 'none' };
  if (fresh.length > MAX_INDIVIDUAL_TOASTS) return { kind: 'group', count: fresh.length };
  return { kind: 'items', items: fresh };
}

/** Plafonne l'affichage du compteur d'un badge. */
export function badgeLabel(count: number, truncated = false): string {
  if (count > 99) return '99+';
  return truncated ? `${count}+` : String(count);
}
