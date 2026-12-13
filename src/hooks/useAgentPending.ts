import { useSyncExternalStore } from 'react';
import { getPendingSnapshot, subscribePending } from '../lib/agentPendingStore';
import type { PendingSnapshot } from '../lib/agentPending';

/** Missions d'agents à valider, partagées par tous les composants (une seule relecture réseau). */
export function useAgentPending(): PendingSnapshot {
  return useSyncExternalStore(subscribePending, getPendingSnapshot, getPendingSnapshot);
}
