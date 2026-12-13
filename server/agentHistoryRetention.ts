// Durée de conservation de l'historique des échanges avec les agents.
//
// Une discussion ARCHIVÉE (agent_conversations.archived_at) plus ancienne que
// settings.agent_history_retention_days est supprimée avec ses messages, cabinet par cabinet.
// NULL = conservation sans limite (le défaut : rien n'est supprimé sans choix explicite).
// La conversation en cours (archived_at NULL) n'est jamais touchée, quel que soit son âge ;
// reprendre une archive remet archived_at à NULL, donc la sort de la purge.
// Voir supabase/migrate_agent_history_retention.sql. Même schéma que server/notificationArchiver.ts.
import type { SupabaseClient } from '@supabase/supabase-js';

export const MIN_RETENTION_DAYS = 7;
export const MAX_RETENTION_DAYS = 3650;
const DEFAULT_INTERVAL_HOURS = 24;
const BATCH = 200;
const MAX_BATCHES = 50;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Valide la durée reçue du client : null ou chaîne vide = sans limite, sinon un entier de 7 à 3650.
 * Rend `undefined` pour une valeur refusée (distinct de `null`, valeur légitime).
 */
export function parseRetentionDays(value: unknown): number | null | undefined {
  if (value === null || value === '' || value === undefined) return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n < MIN_RETENTION_DAYS || n > MAX_RETENTION_DAYS) return undefined;
  return n;
}

/** Supprime les discussions archivées depuis plus de `days` jours (messages compris) ; rend leur nombre. */
export async function purgeExpiredConversations(
  admin: SupabaseClient, tenantId: string, days: number, now: Date = new Date(),
): Promise<number> {
  if (!Number.isInteger(days) || days < MIN_RETENTION_DAYS || days > MAX_RETENTION_DAYS) {
    throw new Error(`days doit être un entier de ${MIN_RETENTION_DAYS} à ${MAX_RETENTION_DAYS}`);
  }
  const cutoff = new Date(now.getTime() - days * DAY_MS).toISOString();
  let deleted = 0;
  for (let i = 0; i < MAX_BATCHES; i++) {
    const { data: rows, error } = await admin.from('agent_conversations').select('id')
      .eq('tenant_id', tenantId).not('archived_at', 'is', null).lt('archived_at', cutoff).limit(BATCH);
    if (error) throw error;
    const ids = (rows || []).map((r: any) => r.id);
    if (ids.length === 0) break;
    // Les messages d'abord : si leur suppression échoue, la discussion reste entière, jamais tronquée.
    const { error: msgError } = await admin.from('agent_messages').delete().eq('tenant_id', tenantId).in('conversation_id', ids);
    if (msgError) throw msgError;
    const { error: convError } = await admin.from('agent_conversations').delete().eq('tenant_id', tenantId).in('id', ids);
    if (convError) throw convError;
    deleted += ids.length;
    if (ids.length < BATCH) break;
  }
  return deleted;
}

/** Un cycle : tous les cabinets qui ont réglé une durée. Un cabinet en échec n'arrête pas les autres. */
export async function purgeAllTenants(admin: SupabaseClient, now: Date = new Date()): Promise<number> {
  const { data: rows, error } = await admin.from('settings')
    .select('tenant_id, agent_history_retention_days').not('agent_history_retention_days', 'is', null);
  if (error) {
    // Instance dont la migration n'est pas jouée : rien à purger, pas une panne.
    console.error('[agentHistoryRetention] lecture des réglages impossible :', error.message);
    return 0;
  }
  let total = 0;
  for (const row of (rows || []) as { tenant_id: string; agent_history_retention_days: number }[]) {
    try {
      const n = await purgeExpiredConversations(admin, row.tenant_id, row.agent_history_retention_days, now);
      if (n > 0) console.log(`[agentHistoryRetention] ${n} discussion(s) archivée(s) de plus de ${row.agent_history_retention_days} jours supprimée(s) (cabinet ${row.tenant_id})`);
      total += n;
    } catch (e: any) {
      console.error(`[agentHistoryRetention] purge impossible (cabinet ${row.tenant_id}) :`, e?.message || e);
    }
  }
  return total;
}

/** Purge au démarrage puis à intervalle régulier (AGENT_HISTORY_RETENTION_INTERVAL_HOURS, 24 h par défaut). Rend l'arrêt. */
export function startAgentHistoryRetention(admin: SupabaseClient): () => void {
  const hours = parseInt(process.env.AGENT_HISTORY_RETENTION_INTERVAL_HOURS || '', 10);
  const intervalMs = (Number.isInteger(hours) && hours >= 1 ? hours : DEFAULT_INTERVAL_HOURS) * 3_600_000;
  const cycle = () => { purgeAllTenants(admin).catch(e => console.error('[agentHistoryRetention] cycle en échec :', e?.message || e)); };
  cycle();
  const timer = setInterval(cycle, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
