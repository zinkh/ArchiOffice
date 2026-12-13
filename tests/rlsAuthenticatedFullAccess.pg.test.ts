// supabase/migrate_zz_rls_retire_authenticated_full_access.sql (issue #768) contre un VRAI Postgres :
// reproduit la politique « Authenticated full access » posée à la main sur le cloud, joue la migration, puis
// vérifie en tant que rôle `authenticated` (cabinet A contre cabinet B) que l'isolation tient, y compris pour
// les secrets de settings du cabinet B. Ignoré sans PGHOST, exécuté par la CI.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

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
  CREATE TABLE profiles (id uuid PRIMARY KEY, tenant_id uuid NOT NULL);
  CREATE FUNCTION my_tenant_id() RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
    AS $$ SELECT tenant_id FROM profiles WHERE id = auth.uid() $$;

  CREATE TABLE projects (id text PRIMARY KEY, tenant_id uuid NOT NULL, name text);
  CREATE TABLE project_team (id text PRIMARY KEY, project_id text NOT NULL REFERENCES projects(id));
  CREATE TABLE settings (id text PRIMARY KEY, tenant_id uuid NOT NULL, agency_name text,
    smtp_host text, smtp_pass text, zoho_refresh_token text, ragic_api_key text);

  ALTER TABLE projects ENABLE ROW LEVEL SECURITY;
  ALTER TABLE project_team ENABLE ROW LEVEL SECURITY;
  ALTER TABLE settings ENABLE ROW LEVEL SECURITY;
  CREATE POLICY tenant_isolation ON projects USING (tenant_id = my_tenant_id());
  CREATE POLICY tenant_isolation ON settings USING (tenant_id = my_tenant_id());
  CREATE POLICY tenant_isolation ON project_team
    USING (project_id IN (SELECT id FROM projects WHERE tenant_id = my_tenant_id()));
  -- La politique posée à la main sur le cloud.
  CREATE POLICY "Authenticated full access" ON projects FOR ALL TO authenticated USING (true) WITH CHECK (true);
  CREATE POLICY "Authenticated full access" ON settings FOR ALL TO authenticated USING (true) WITH CHECK (true);
  CREATE POLICY "Authenticated full access" ON project_team FOR ALL TO authenticated USING (true) WITH CHECK (true);
  GRANT USAGE ON SCHEMA public TO anon, authenticated;
  GRANT ALL ON projects, project_team, settings TO anon, authenticated;
`;

describe.skipIf(!hasPostgres)('migrate_zz_rls_retire_authenticated_full_access : isolation entre cabinets sur un vrai Postgres', () => {
  it('retire la politique large, cloisonne les cabinets (secrets compris), et reste rejouable', async () => {
    const { Client, Pool } = await import('pg');
    const base = {
      host: process.env.PGHOST,
      port: process.env.PGPORT ? parseInt(process.env.PGPORT, 10) : 5432,
      user: process.env.PGUSER || 'postgres',
      password: process.env.PGPASSWORD || 'postgres',
    };
    const dbName = `rls_full_access_test_${process.pid}_${Date.now()}`;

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
        INSERT INTO projects VALUES ('pa', '${A}', 'Affaire A'), ('pb', '${B}', 'Affaire B');
        INSERT INTO project_team VALUES ('ta', 'pa'), ('tb', 'pb');
        INSERT INTO settings VALUES ('sa', '${A}', 'Cabinet A', 'smtp.a', 'secret-a', 'rt-a', 'key-a'),
                                    ('sb', '${B}', 'Cabinet B', 'smtp.b', 'secret-b', 'rt-b', 'key-b');
      `);

      // En tant que l'utilisateur du cabinet A, rôle authenticated, comme PostgREST.
      const asUserA = async <T>(sql: string): Promise<T[]> => {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          await client.query(`SET LOCAL ROLE authenticated`);
          await client.query(`SELECT set_config('request.jwt.claim.sub', '${USER_A}', true)`);
          const res = await client.query(sql);
          await client.query('ROLLBACK');
          return res.rows as T[];
        } catch (e) {
          await client.query('ROLLBACK').catch(() => {});
          throw e;
        } finally { client.release(); }
      };

      // Avant : la fuite existe.
      expect((await asUserA<{ id: string }>('SELECT id FROM projects ORDER BY id')).map(r => r.id)).toEqual(['pa', 'pb']);
      expect(await asUserA('SELECT smtp_pass FROM settings')).toHaveLength(2);

      const sql = readFileSync(join(__dirname, '../supabase/migrate_zz_rls_retire_authenticated_full_access.sql'), 'utf8');
      await pool.query(sql);
      await pool.query(sql); // rejouable

      // Après : seul le cabinet A est visible, en lecture comme en écriture.
      expect((await asUserA<{ id: string }>('SELECT id FROM projects ORDER BY id')).map(r => r.id)).toEqual(['pa']);
      expect((await asUserA<{ id: string }>('SELECT id FROM project_team ORDER BY id')).map(r => r.id)).toEqual(['ta']);
      expect((await asUserA<{ id: string }>('SELECT id FROM settings ORDER BY id')).map(r => r.id)).toEqual(['sa']);
      expect(await asUserA(`UPDATE projects SET name = 'piraté' WHERE id = 'pb' RETURNING id`)).toHaveLength(0);
      await expect(asUserA(`INSERT INTO projects VALUES ('px', '${B}', 'intrus')`)).rejects.toThrow();

      // Les secrets du cabinet B ne sont plus lisibles ; ceux du cabinet A le restent (synchronisation Electron).
      expect(await asUserA<{ smtp_pass: string }>('SELECT smtp_pass FROM settings')).toEqual([{ smtp_pass: 'secret-a' }]);
      expect(await asUserA(`UPDATE settings SET smtp_pass = 'x' WHERE id = 'sb' RETURNING id`)).toHaveLength(0);
      expect(await asUserA(`UPDATE settings SET agency_name = 'ok' WHERE id = 'sa' RETURNING id`)).toHaveLength(1);

      // Droits hors RLS retirés à authenticated.
      await expect(asUserA('TRUNCATE projects')).rejects.toThrow(/permission denied/);

      // anon : plus aucun droit sur les tables concernées.
      const anon = await pool.connect();
      try {
        await anon.query('BEGIN');
        await anon.query('SET LOCAL ROLE anon');
        await expect(anon.query('SELECT id FROM projects')).rejects.toThrow(/permission denied/);
      } finally { await anon.query('ROLLBACK').catch(() => {}); anon.release(); }

      // Le propriétaire (service_role côté Supabase) voit toujours tout : le serveur Express n'est pas touché.
      expect((await pool.query('SELECT id FROM projects')).rows).toHaveLength(2);
    } finally {
      await pool.end().catch(() => {});
      await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`).catch(() => {});
      await admin.end().catch(() => {});
    }
  }, 60_000);
});
