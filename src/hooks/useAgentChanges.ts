import { useSyncExternalStore } from 'react';
import { getChangesSnapshot, subscribeChanges } from '../lib/agentChangesStore';
import type { ChangesSnapshot } from '../lib/agentPending';

/** Modifications d'agents à valider ou annuler, partagées par tous les composants. */
export function useAgentChanges(): ChangesSnapshot {
  return useSyncExternalStore(subscribeChanges, getChangesSnapshot, getChangesSnapshot);
}
