// supabase/migrate_zz_sync_log_retention.sql et server/syncLogRetention.ts contre un VRAI Postgres :
// purge à N jours, compaction par ligne, fonctions fermées aux rôles d'API, migration rejouable, et le même remède
// sur le Postgres local d'Electron (SQL direct, sans la migration). Ignoré sans PGHOST, exécuté par la CI.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const hasPostgres = !!process.env.PGHOST;
const A = '00000000-0000-0000-0000-00000000000a';
const B = '00000000-0000-0000-0000-00000000000b';

const SCHEMA = `
  DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
  END $$;
  GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
  CREATE TABLE sync_log (
    id BIGSERIAL PRIMARY KEY, tenant_id UUID NOT NULL, table_name TEXT NOT NULL, row_id TEXT NOT NULL,
    op TEXT NOT NULL, row_data JSONB, logged_at TIMESTAMPTZ NOT NULL DEFAULT now(), origin TEXT NOT NULL DEFAULT 'cloud'
  );
  GRANT ALL ON sync_log TO service_role;
`;

const SEED = `
  INSERT INTO sync_log (tenant_id, table_name, row_id, op, logged_at) VALUES
    ('${A}', 'projects', 'p1', 'UPDATE', now() - interval '45 days'),
    ('${A}', 'projects', 'p1', 'UPDATE', now() - interval '31 days'),
    ('${A}', 'projects', 'p1', 'UPDATE', now() - interval '29 days'),
    ('${A}', 'projects', 'p1', 'UPDATE', now()),
    ('${A}', 'dpgfs', 'd1', 'UPDATE', now() - interval '3 days'),
    ('${A}', 'dpgfs', 'd1', 'UPDATE', now() - interval '2 days'),
    ('${A}', 'dpgfs', 'd1', 'UPDATE', now() - interval '1 days'),
    ('${A}', 'dpgfs', 'd2', 'UPDATE', now() - interval '1 days'),
    ('${B}', 'dpgfs', 'd1', 'UPDATE', now() - interval '1 days'),
    ('${B}', 'dpgfs', 'd1', 'UPDATE', now());
`;

const connection = () => ({
  host: process.env.PGHOST,
  port: process.env.PGPORT ? parseInt(process.env.PGPORT, 10) : 5432,
  user: process.env.PGUSER || 'postgres',
  password: process.env.PGPASSWORD || 'postgres',
});

async function withDatabase<T>(prefix: string, run: (ctx: { pool: any; url: string }) => Promise<T>): Promise<T> {
  const { Client, Pool } = await import('pg');
  const dbName = `${prefix}_${process.pid}_${Date.now()}`;
  const c = connection();
  const admin = new Client({ ...c, database: process.env.PGDATABASE || 'postgres' });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${dbName}`);
  const pool = new Pool({ ...c, database: dbName, max: 4 });
  pool.on('error', () => {});
  pool.on('connect', client => { client.on('error', () => {}); });
  try {
    return await run({ pool, url: `postgres://${c.user}:${c.password}@${c.host}:${c.port}/${dbName}` });
  } finally {
    await pool.end().catch(() => {});
    await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`).catch(() => {});
    await admin.end().catch(() => {});
  }
}

const count = async (pool: any, where: string) =>
  Number((await pool.query(`SELECT count(*)::int AS n FROM sync_log WHERE ${where}`)).rows[0].n);

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe.skipIf(!hasPostgres)('migrate_zz_sync_log_retention : purge et compaction sur un vrai Postgres', () => {
  it('purge au-delà de N jours, compacte une ligne, ferme les fonctions aux rôles d\'API et se rejoue', async () => {
    await withDatabase('sync_retention_test', async ({ pool }) => {
      await pool.query(SCHEMA);
      await pool.query(SEED);
      const sql = readFileSync(join(__dirname, '../supabase/migrate_zz_sync_log_retention.sql'), 'utf8');
      await pool.query(sql);
      await pool.query(sql); // rejouable

      // Une durée invalide est refusée sans rien supprimer.
      await expect(pool.query('SELECT purge_sync_log(0)')).rejects.toThrow(/au moins 1/);
      expect(await count(pool, 'true')).toBe(10);

      // 30 jours : les entrées de 45 et 31 jours partent, celle de 29 jours reste.
      expect((await pool.query('SELECT purge_sync_log(30) AS n')).rows[0].n).toBe('2');
      expect(await count(pool, `row_id = 'p1'`)).toBe(2);

      // Compaction de dpgfs/d1 du cabinet A : seule la plus récente reste, rien d'autre ne bouge.
      expect((await pool.query(`SELECT compact_sync_log_row('${A}', 'dpgfs', 'd1') AS n`)).rows[0].n).toBe('2');
      expect(await count(pool, `tenant_id = '${A}' AND table_name = 'dpgfs' AND row_id = 'd1'`)).toBe(1);
      expect(await count(pool, `tenant_id = '${A}' AND table_name = 'dpgfs' AND row_id = 'd2'`)).toBe(1);
      expect(await count(pool, `tenant_id = '${B}'`)).toBe(2);
      const gardee = await pool.query(`SELECT logged_at > now() - interval '25 hours' AS recente FROM sync_log WHERE tenant_id = '${A}' AND table_name = 'dpgfs' AND row_id = 'd1'`);
      expect(gardee.rows[0].recente).toBe(true);

      // Fonctions réservées au serveur, avec search_path fixé.
      const priv = await pool.query(`
        SELECT has_function_privilege('anon', 'purge_sync_log(integer)', 'EXECUTE') AS anon_purge,
               has_function_privilege('authenticated', 'purge_sync_log(integer)', 'EXECUTE') AS auth_purge,
               has_function_privilege('authenticated', 'compact_sync_log_row(uuid, text, text)', 'EXECUTE') AS auth_compact,
               has_function_privilege('service_role', 'purge_sync_log(integer)', 'EXECUTE') AS service_purge,
               has_function_privilege('service_role', 'compact_sync_log_row(uuid, text, text)', 'EXECUTE') AS service_compact`);
      expect(priv.rows[0]).toEqual({ anon_purge: false, auth_purge: false, auth_compact: false, service_purge: true, service_compact: true });
      const cfg = await pool.query(`SELECT proconfig FROM pg_proc WHERE proname IN ('purge_sync_log', 'compact_sync_log_row')`);
      for (const row of cfg.rows) expect(row.proconfig).toContain('search_path=public');
    });
  }, 60_000);

  it('se rejoue sans erreur sur une base sans sync_log ni rôles Supabase', async () => {
    await withDatabase('sync_retention_empty', async ({ pool }) => {
      const sql = readFileSync(join(__dirname, '../supabase/migrate_zz_sync_log_retention.sql'), 'utf8');
      await expect(pool.query(sql)).resolves.toBeDefined();
    });
  }, 60_000);

  it('applique le même remède au Postgres local d\'Electron, sans la migration', async () => {
    await withDatabase('sync_retention_local', async ({ pool, url }) => {
      await pool.query(SCHEMA);
      await pool.query(SEED);
      vi.stubEnv('OFFLINE_MODE', 'true');
      vi.stubEnv('OFFLINE_PG_URL', url);
      vi.resetModules();
      const { purgeSyncLog, compactSyncLogRow } = await import('../server/syncLogRetention');
      // En mode local, `admin` n'est jamais appelé : un client qui plante prouve que seul `pg` est utilisé.
      const admin = { rpc: () => { throw new Error('rpc ne doit pas être appelé en mode local'); } } as any;

      expect(await purgeSyncLog(admin, 30)).toBe(2);
      expect(await count(pool, `row_id = 'p1'`)).toBe(2);
      expect(await compactSyncLogRow(admin, A, 'dpgfs', 'd1')).toBe(2);
      expect(await count(pool, `tenant_id = '${A}' AND table_name = 'dpgfs' AND row_id = 'd1'`)).toBe(1);
      expect(await count(pool, `tenant_id = '${B}'`)).toBe(2);
    });
  }, 60_000);

  it('tolère un Postgres local sans table sync_log', async () => {
    await withDatabase('sync_retention_nolog', async ({ pool, url }) => {
      await pool.query('SELECT 1');
      vi.stubEnv('OFFLINE_MODE', 'true');
      vi.stubEnv('OFFLINE_PG_URL', url);
      vi.resetModules();
      const { purgeSyncLog, compactSyncLogRow } = await import('../server/syncLogRetention');
      const admin = {} as any;
      expect(await purgeSyncLog(admin, 30)).toBe(0);
      expect(await compactSyncLogRow(admin, A, 'dpgfs', 'd1')).toBe(0);
    });
  }, 60_000);
});
