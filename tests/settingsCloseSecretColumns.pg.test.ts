// supabase/migrate_zz_settings_close_secret_columns.sql (issue #768, lot 2b) contre un VRAI Postgres :
// un membre du cabinet ne lit ni n'écrit plus les colonnes de secrets de settings par l'API REST, la fonction
// get_settings_for_sync() lui rend sa ligne sans secrets (et seulement la sienne), le reste de settings reste
// utilisable, et la migration est rejouable. Ignoré sans PGHOST, exécuté par la CI.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SETTINGS_SECRET_COLUMNS } from '../server/settingsSecrets';

const hasPostgres = !!process.env.PGHOST;
const A = '00000000-0000-0000-0000-00000000000a';
const B = '00000000-0000-0000-0000-00000000000b';
const USER_A = '00000000-0000-0000-0000-0000000000a1';

const SCHEMA = `
  DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  END $$;
  CREATE SCHEMA IF NOT EXISTS auth;
  CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE
    AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  GRANT USAGE ON SCHEMA auth TO anon, authenticated;
  GRANT USAGE ON SCHEMA public TO anon, authenticated;
  CREATE TABLE profiles (id uuid PRIMARY KEY, tenant_id uuid NOT NULL);
  CREATE FUNCTION my_tenant_id() RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
    AS $$ SELECT tenant_id FROM profiles WHERE id = auth.uid() $$;
  CREATE TABLE settings (id text PRIMARY KEY, tenant_id uuid NOT NULL UNIQUE, agency_name text, smtp_host text,
    ${SETTINGS_SECRET_COLUMNS.map((c) => `${c} text`).join(', ')});
  ALTER TABLE settings ENABLE ROW LEVEL SECURITY;
  CREATE POLICY tenant_isolation ON settings USING (tenant_id = my_tenant_id()) WITH CHECK (tenant_id = my_tenant_id());
  GRANT ALL ON settings TO anon, authenticated;
`;

describe.skipIf(!hasPostgres)('migrate_zz_settings_close_secret_columns : colonnes de secrets sur un vrai Postgres', () => {
  it('ferme les secrets à authenticated, garde le reste utilisable, fournit get_settings_for_sync, et reste rejouable', async () => {
    const { Client, Pool } = await import('pg');
    const base = {
      host: process.env.PGHOST,
      port: process.env.PGPORT ? parseInt(process.env.PGPORT, 10) : 5432,
      user: process.env.PGUSER || 'postgres',
      password: process.env.PGPASSWORD || 'postgres',
    };
    const dbName = `settings_cols_test_${process.pid}_${Date.now()}`;
    const admin = new Client({ ...base, database: process.env.PGDATABASE || 'postgres' });
    await admin.connect();
    await admin.query(`CREATE DATABASE ${dbName}`);
    const pool = new Pool({ ...base, database: dbName, max: 4 });
    pool.on('error', () => {});
    pool.on('connect', client => { client.on('error', () => {}); });
    try {
      await pool.query(SCHEMA);
      await pool.query(`
        INSERT INTO profiles VALUES ('${USER_A}', '${A}');
        INSERT INTO settings (id, tenant_id, agency_name, smtp_host, smtp_pass, zoho_refresh_token, ragic_api_key)
          VALUES ('sa', '${A}', 'Cabinet A', 'smtp.a', 'secret-a', 'rt-a', 'key-a'),
                 ('sb', '${B}', 'Cabinet B', 'smtp.b', 'secret-b', 'rt-b', 'key-b');
      `);

      const asRole = async <T>(role: string, sql: string): Promise<T[]> => {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          await client.query(`SET LOCAL ROLE ${role}`);
          await client.query(`SELECT set_config('request.jwt.claim.sub', '${USER_A}', true)`);
          const res = await client.query(sql);
          await client.query('ROLLBACK');
          return res.rows as T[];
        } catch (e) {
          await client.query('ROLLBACK').catch(() => {});
          throw e;
        } finally { client.release(); }
      };

      // Avant : le secret du cabinet A est lisible et modifiable directement.
      expect(await asRole('authenticated', 'SELECT smtp_pass FROM settings')).toEqual([{ smtp_pass: 'secret-a' }]);

      const sql = readFileSync(join(__dirname, '../supabase/migrate_zz_settings_close_secret_columns.sql'), 'utf8');
      await pool.query(sql);
      await pool.query(sql); // rejouable

      // Après : plus aucune lecture ni écriture directe des secrets, colonne par colonne comme en select *.
      for (const col of SETTINGS_SECRET_COLUMNS) {
        await expect(asRole('authenticated', `SELECT ${col} FROM settings`)).rejects.toThrow(/permission denied/);
        await expect(asRole('authenticated', `UPDATE settings SET ${col} = 'x'`)).rejects.toThrow(/permission denied/);
      }
      await expect(asRole('authenticated', 'SELECT * FROM settings')).rejects.toThrow(/permission denied/);

      // Le reste de settings fonctionne : lecture, mise à jour, insertion sans secrets (ce que fait Electron).
      expect(await asRole('authenticated', 'SELECT agency_name, smtp_host FROM settings')).toEqual([{ agency_name: 'Cabinet A', smtp_host: 'smtp.a' }]);
      expect(await asRole('authenticated', `UPDATE settings SET agency_name = 'Cabinet A bis' WHERE id = 'sa' RETURNING id`)).toHaveLength(1);
      expect(await asRole('authenticated', `UPDATE settings SET agency_name = 'piraté' WHERE id = 'sb' RETURNING id`)).toHaveLength(0);
      expect(await asRole('authenticated',
        `INSERT INTO settings (id, tenant_id, agency_name) VALUES ('sa2', '${A}', 'doublon') ON CONFLICT (tenant_id) DO UPDATE SET agency_name = EXCLUDED.agency_name RETURNING id`))
        .toHaveLength(1);

      // get_settings_for_sync : la ligne du cabinet de l'appelant, sans un seul secret, rien d'un autre cabinet.
      const rows = await asRole<{ get_settings_for_sync: Record<string, unknown> }>('authenticated', 'SELECT * FROM get_settings_for_sync()');
      expect(rows).toHaveLength(1);
      const row = rows[0].get_settings_for_sync;
      expect(row.agency_name).toBe('Cabinet A');
      expect(row.tenant_id).toBe(A);
      for (const col of SETTINGS_SECRET_COLUMNS) expect(row).not.toHaveProperty(col);

      // anon ne peut ni appeler la fonction ni toucher à la table.
      await expect(asRole('anon', 'SELECT * FROM get_settings_for_sync()')).rejects.toThrow(/permission denied/);
      await expect(asRole('anon', 'SELECT agency_name FROM settings')).rejects.toThrow();

      // Le propriétaire (service_role côté Supabase, serveur Express) lit toujours tout.
      const owner = await pool.query(`SELECT smtp_pass FROM settings WHERE id = 'sa'`);
      expect(owner.rows[0].smtp_pass).toBe('secret-a');
    } finally {
      await pool.end().catch(() => {});
      await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`).catch(() => {});
      await admin.end().catch(() => {});
    }
  }, 60_000);

  it('la liste des secrets de la migration est identique à celle de server/settingsSecrets.ts', () => {
    const migration = readFileSync(join(__dirname, '../supabase/migrate_zz_settings_close_secret_columns.sql'), 'utf8');
    const quoted = [...migration.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
    for (const col of SETTINGS_SECRET_COLUMNS) expect(quoted.filter((q) => q === col)).toHaveLength(2);
    // Aucune autre chaîne d'allure secrète (mot de passe, jeton, clé d'API) ne doit traîner dans la migration :
    // ce serait une colonne de secret ajoutée ici sans l'être dans server/settingsSecrets.ts.
    const known = new Set<string>(SETTINGS_SECRET_COLUMNS);
    const secretLooking = quoted.filter((q) => /(pass|secret|token|api_key|password)/.test(q));
    expect(secretLooking.every((q) => known.has(q))).toBe(true);
  });
});
