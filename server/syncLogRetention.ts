// Rétention de `sync_log` (issue #768) : la table recopie la ligne ENTIÈRE à chaque écriture
// (déclencheur log_sync_change) et `dpgfs` pèse environ 103 ko par version, d'où 645 Mo en production.
//   - purge périodique des entrées de plus de SYNC_LOG_RETENTION_DAYS jours (30 par défaut) ;
//   - compaction d'une ligne (ne garder que sa dernière entrée) quand une version du DPGF est figée.
//
// Deux bases, même remède. Cloud : les fonctions SQL `purge_sync_log` et `compact_sync_log_row`
// (supabase/migrate_zz_sync_log_retention.sql) par supabaseAdmin.rpc. Client Electron : le même SQL envoyé
// directement au Postgres local (OFFLINE_PG_URL), sans dépendre de la migration. La `sync_log` locale n'est jamais
// relue (la file d'envoi du poste est `_local_pending_push`, server/localPendingPush.ts), la purger est sans risque.
import type { SupabaseClient } from '@supabase/supabase-js';
import { Pool } from 'pg';

export const DEFAULT_RETENTION_DAYS = 30;
export const DEFAULT_INTERVAL_HOURS = 24;
const UNDEFINED_TABLE = '42P01';

/** Entier strictement positif lu dans l'environnement, sinon la valeur par défaut. */
function positiveInt(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 ? n : fallback;
}

export const retentionDays = (env: NodeJS.ProcessEnv = process.env): number =>
  positiveInt(env.SYNC_LOG_RETENTION_DAYS, DEFAULT_RETENTION_DAYS);

export const retentionIntervalHours = (env: NodeJS.ProcessEnv = process.env): number =>
  positiveInt(env.SYNC_LOG_RETENTION_INTERVAL_HOURS, DEFAULT_INTERVAL_HOURS);

let localPool: Pool | null = null;
function localPgUrl(): string | null {
  return process.env.OFFLINE_MODE === 'true' && process.env.OFFLINE_PG_URL ? process.env.OFFLINE_PG_URL : null;
}
function getLocalPool(url: string): Pool {
  if (!localPool) {
    localPool = new Pool({ connectionString: url, max: 2 });
    // Sans écouteur, la coupure d'une connexion inactive (redémarrage du Postgres local) ferait tomber le serveur.
    localPool.on('error', (e) => console.error('[sync_log] connexion au Postgres local perdue', e.message));
  }
  return localPool;
}

/** Une requête sur le Postgres local ; une base sans `sync_log` (installation neuve) vaut 0 ligne, pas une erreur. */
async function localDelete(url: string, sql: string, params: unknown[]): Promise<number> {
  try {
    const res = await getLocalPool(url).query(sql, params);
    return res.rowCount ?? 0;
  } catch (e: any) {
    if (e?.code === UNDEFINED_TABLE) return 0;
    throw e;
  }
}

/** Supprime les entrées de plus de `days` jours ; rend le nombre de lignes supprimées. */
export async function purgeSyncLog(admin: SupabaseClient, days: number = retentionDays()): Promise<number> {
  if (!Number.isInteger(days) || days < 1) throw new Error('days doit être un entier au moins égal à 1');
  const url = localPgUrl();
  if (url) {
    return localDelete(url, `DELETE FROM sync_log WHERE logged_at < now() - make_interval(days => $1)`, [days]);
  }
  const { data, error } = await admin.rpc('purge_sync_log', { p_days: days });
  if (error) throw error;
  return Number(data ?? 0);
}

/** Ne garde que la dernière entrée de `sync_log` pour cette ligne ; rend le nombre d'entrées supprimées. */
export async function compactSyncLogRow(admin: SupabaseClient, tenantId: string, table: string, rowId: string): Promise<number> {
  const url = localPgUrl();
  if (url) {
    return localDelete(url, `
      DELETE FROM sync_log s
       WHERE s.tenant_id = $1 AND s.table_name = $2 AND s.row_id = $3
         AND s.id < (SELECT max(m.id) FROM sync_log m WHERE m.tenant_id = $1 AND m.table_name = $2 AND m.row_id = $3)`,
    [tenantId, table, rowId]);
  }
  const { data, error } = await admin.rpc('compact_sync_log_row', { p_tenant_id: tenantId, p_table_name: table, p_row_id: rowId });
  if (error) throw error;
  return Number(data ?? 0);
}

/** Compaction en meilleur effort : l'écriture qui l'appelle est déjà faite, un échec ne doit jamais la faire perdre. */
export async function compactSyncLogRowQuietly(admin: SupabaseClient, tenantId: string, table: string, rowId: string): Promise<void> {
  try {
    await compactSyncLogRow(admin, tenantId, table, rowId);
  } catch (e) {
    console.error('[sync_log] compaction impossible', table, rowId, e);
  }
}

/** Purge au démarrage puis à intervalle régulier. Rend l'arrêt, pour les tests. */
export function startSyncLogRetention(admin: SupabaseClient): () => void {
  const cycle = async () => {
    try {
      const days = retentionDays();
      const deleted = await purgeSyncLog(admin, days);
      if (deleted > 0) console.log(`[sync_log] ${deleted} entrée(s) de plus de ${days} jours supprimée(s)`);
    } catch (e) {
      console.error('[sync_log] purge impossible', e);
    }
  };
  void cycle();
  const timer = setInterval(() => void cycle(), retentionIntervalHours() * 3_600_000);
  timer.unref();
  return () => clearInterval(timer);
}
