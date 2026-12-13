// Colonnes de `settings` qui portent des identifiants réels (mot de passe SMTP, secrets et jetons OAuth,
// clés d'API). Source unique : server/routes/settings.ts (masquage de la réponse) et la synchronisation du client
// Electron (cloudSync.ts, initialImport.ts) s'y réfèrent. Les migrations SQL qui en dépendent
// (migrate_zz_sync_log_strip_settings_secrets.sql et le lot de fermeture des colonnes) en répètent la liste :
// tests/settingsSecrets.test.ts échoue si elles divergent. Ajouter ici toute nouvelle colonne de secret.
import type { SupabaseClient } from '@supabase/supabase-js';

export const SETTINGS_SECRET_COLUMNS: readonly string[] = [
  'smtp_pass', 'zoho_client_secret', 'zoho_refresh_token', 'zoho_books_refresh_token',
  'zoho_sign_refresh_token', 'docuseal_api_key', 'firma_workspace_api_key', 'ragic_api_key',
  'odoo_api_key', 'superpdp_client_secret', 'chorus_pro_piste_client_secret',
  'chorus_pro_technical_password',
];

export const SETTINGS_SECRET_COLUMN_SET: ReadonlySet<string> = new Set(SETTINGS_SECRET_COLUMNS);

/** Retire les secrets d'une ligne de `settings` ; toute autre table est rendue telle quelle. */
export function stripSettingsSecrets<T extends Record<string, any>>(table: string, row: T): T {
  if (table !== 'settings' || !row) return row;
  const out: Record<string, any> = {};
  for (const [key, value] of Object.entries(row)) {
    if (!SETTINGS_SECRET_COLUMN_SET.has(key)) out[key] = value;
  }
  return out as T;
}

/**
 * Lit les réglages du cabinet sur le cloud pour l'import initial du client Electron, sans les secrets.
 * Passe par la fonction `get_settings_for_sync()` du cloud, qui renvoie la ligne sans ses secrets même quand
 * leurs colonnes sont fermées à `authenticated`. Tant que cette fonction n'existe pas côté cloud, ou si elle
 * échoue, retombe sur la lecture directe (select *) dont le résultat est dépouillé ici.
 */
export async function fetchSettingsForSync(cloudClient: SupabaseClient, tenantId: string): Promise<Record<string, any>[]> {
  try {
    const rpc = await cloudClient.rpc('get_settings_for_sync');
    if (!rpc.error && Array.isArray(rpc.data)) {
      return rpc.data.map((row: Record<string, any>) => stripSettingsSecrets('settings', row));
    }
  } catch {
    // Fonction absente ou injoignable : on retombe sur la lecture directe ci-dessous.
  }
  const { data, error } = await cloudClient.from('settings').select('*').eq('tenant_id', tenantId);
  if (error) throw new Error(`settings: ${error.message}`);
  return (data ?? []).map((row: Record<string, any>) => stripSettingsSecrets('settings', row));
}
