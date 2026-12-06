// supabase/migrate_zz_security_advisor_lot3.sql (issue #768, lot 3) contre un VRAI Postgres : un membre du cabinet ne
// peut plus écrire dans `tenants` (plan, crédits IA, abonnement, suppression) ni appeler les fonctions de crédits ;
// anon n'exécute plus les fonctions SECURITY DEFINER ; la lecture de son cabinet et les politiques RLS continuent de
// fonctionner ; la migration est rejouable. Ignoré sans PGHOST, exécuté par la CI.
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
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
  END $$;
  ALTER ROLE service_role BYPASSRLS; -- comme sur Supabase : le serveur ignore le RLS
  CREATE SCHEMA IF NOT EXISTS auth;
  CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE
    AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
  GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
  CREATE TABLE profiles (id uuid PRIMARY KEY, tenant_id uuid NOT NULL);
  CREATE FUNCTION my_tenant_id() RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
    AS $$ SELECT tenant_id FROM profiles WHERE id = auth.uid() $$;
  GRANT EXECUTE ON FUNCTION my_tenant_id() TO anon, authenticated, service_role;
  CREATE TABLE tenants (id uuid PRIMARY KEY, name text, plan text, ai_credit_balance_eur_cents integer DEFAULT 0,
    internal_notes text);
  ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
  CREATE POLICY own_tenant ON tenants USING (id = my_tenant_id());
  GRANT ALL ON tenants TO anon, authenticated, service_role;
  CREATE FUNCTION increment_ai_credits(p_tenant_id uuid, p_amount_cents integer) RETURNS void LANGUAGE sql
    AS $$ UPDATE tenants SET ai_credit_balance_eur_cents = ai_credit_balance_eur_cents + p_amount_cents WHERE id = p_tenant_id $$;
  GRANT EXECUTE ON FUNCTION increment_ai_credits(uuid, integer) TO anon, authenticated, service_role;
  CREATE FUNCTION log_sync_change() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
    AS $$ BEGIN RETURN NEW; END $$;
  GRANT EXECUTE ON FUNCTION log_sync_change() TO anon, authenticated, service_role;
`;

const connection = () => ({
  host: process.env.PGHOST,
  port: process.env.PGPORT ? parseInt(process.env.PGPORT, 10) : 5432,
  user: process.env.PGUSER || 'postgres',
  password: process.env.PGPASSWORD || 'postgres',
});

describe.skipIf(!hasPostgres)('migrate_zz_security_advisor_lot3 : facturation et fonctions sur un vrai Postgres', () => {
  it('ferme l\'écriture de tenants et les fonctions de crédits, garde la lecture et le RLS, et reste rejouable', async () => {
    const { Client, Pool } = await import('pg');
    const dbName = `advisor_lot3_test_${process.pid}_${Date.now()}`;
    const admin = new Client({ ...connection(), database: process.env.PGDATABASE || 'postgres' });
    await admin.connect();
    await admin.query(`CREATE DATABASE ${dbName}`);
    const pool = new Pool({ ...connection(), database: dbName, max: 4 });
    pool.on('error', () => {});
    pool.on('connect', client => { client.on('error', () => {}); });
    try {
      await pool.query(SCHEMA);
      await pool.query(`
        INSERT INTO profiles VALUES ('${USER_A}', '${A}');
        INSERT INTO tenants (id, name, plan, ai_credit_balance_eur_cents, internal_notes)
          VALUES ('${A}', 'Cabinet A', 'trial', 0, 'note A'), ('${B}', 'Cabinet B', 'trial', 0, 'note B');
      `);

      // `commit` : vrai pour garder l'écriture et relire l'état ensuite, faux pour tout annuler.
      const asRole = async <T>(role: string, sql: string, commit = false): Promise<T[]> => {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          await client.query(`SET LOCAL ROLE ${role}`);
          await client.query(`SELECT set_config('request.jwt.claim.sub', '${USER_A}', true)`);
          const res = await client.query(sql);
          await client.query(commit ? 'COMMIT' : 'ROLLBACK');
          return res.rows as T[];
        } catch (e) {
          await client.query('ROLLBACK').catch(() => {});
          throw e;
        } finally { client.release(); }
      };

      // Avant : un membre se donne un abonnement et des crédits, directement et par la fonction.
      expect(await asRole('authenticated', `UPDATE tenants SET plan = 'scale', ai_credit_balance_eur_cents = 999999 WHERE id = '${A}' RETURNING id`)).toHaveLength(1);
      await asRole('authenticated', `SELECT increment_ai_credits('${A}', 5000)`);

      const sql = readFileSync(join(__dirname, '../supabase/migrate_zz_security_advisor_lot3.sql'), 'utf8');
      await pool.query(sql);
      await pool.query(sql); // rejouable

      // Après : plus aucune écriture sur tenants, pour authenticated comme pour anon.
      await expect(asRole('authenticated', `UPDATE tenants SET plan = 'scale' WHERE id = '${A}'`)).rejects.toThrow(/permission denied/);
      await expect(asRole('authenticated', `UPDATE tenants SET ai_credit_balance_eur_cents = 999999 WHERE id = '${A}'`)).rejects.toThrow(/permission denied/);
      await expect(asRole('authenticated', `INSERT INTO tenants (id, name) VALUES ('${USER_A}', 'faux')`)).rejects.toThrow(/permission denied/);
      await expect(asRole('authenticated', `DELETE FROM tenants WHERE id = '${A}'`)).rejects.toThrow(/permission denied/);
      await expect(asRole('authenticated', 'TRUNCATE tenants')).rejects.toThrow(/permission denied/);
      await expect(asRole('anon', 'SELECT id FROM tenants')).rejects.toThrow(/permission denied/);

      // Les fonctions de crédits sont fermées à authenticated et à anon.
      await expect(asRole('authenticated', `SELECT increment_ai_credits('${A}', 5000)`)).rejects.toThrow(/permission denied/);
      await expect(asRole('anon', `SELECT increment_ai_credits('${A}', 5000)`)).rejects.toThrow(/permission denied/);

      // La lecture de son propre cabinet, et seulement le sien, continue de passer par la politique RLS.
      expect(await asRole('authenticated', 'SELECT id, name FROM tenants')).toEqual([{ id: A, name: 'Cabinet A' }]);

      // anon n'exécute plus les fonctions SECURITY DEFINER ; authenticated garde celle des politiques.
      await expect(asRole('anon', 'SELECT my_tenant_id()')).rejects.toThrow(/permission denied/);
      expect(await asRole('authenticated', 'SELECT my_tenant_id() AS t')).toEqual([{ t: A }]);

      // Une fonction de déclencheur n'est plus exécutable par les rôles d'API.
      const priv = await pool.query(`
        SELECT has_function_privilege('authenticated', 'log_sync_change()', 'EXECUTE') AS auth_exec,
               has_function_privilege('anon', 'log_sync_change()', 'EXECUTE') AS anon_exec,
               has_function_privilege('service_role', 'increment_ai_credits(uuid, integer)', 'EXECUTE') AS service_credit`);
      expect(priv.rows[0]).toEqual({ auth_exec: false, anon_exec: false, service_credit: true });

      // search_path fixé sur la fonction de crédits.
      const cfg = await pool.query(`SELECT proconfig FROM pg_proc WHERE proname = 'increment_ai_credits'`);
      expect(cfg.rows[0].proconfig).toContain('search_path=public');

      // Le serveur (service_role) crédite et met à jour comme avant.
      await asRole('service_role', `SELECT increment_ai_credits('${B}', 700)`, true);
      await asRole('service_role', `UPDATE tenants SET plan = 'pro' WHERE id = '${B}'`, true);
      const owner = await pool.query(`SELECT plan, ai_credit_balance_eur_cents AS c FROM tenants WHERE id = '${B}'`);
      expect(owner.rows[0]).toEqual({ plan: 'pro', c: 700 });
    } finally {
      await pool.end().catch(() => {});
      await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`).catch(() => {});
      await admin.end().catch(() => {});
    }
  }, 60_000);

  it('rejoue sans erreur sur une base où ni tenants ni les fonctions n\'existent', async () => {
    const { Client } = await import('pg');
    const dbName = `advisor_lot3_empty_${process.pid}_${Date.now()}`;
    const admin = new Client({ ...connection(), database: process.env.PGDATABASE || 'postgres' });
    await admin.connect();
    await admin.query(`CREATE DATABASE ${dbName}`);
    const db = new Client({ ...connection(), database: dbName });
    try {
      await db.connect();
      const sql = readFileSync(join(__dirname, '../supabase/migrate_zz_security_advisor_lot3.sql'), 'utf8');
      await expect(db.query(sql)).resolves.toBeDefined();
    } finally {
      await db.end().catch(() => {});
      await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`).catch(() => {});
      await admin.end().catch(() => {});
    }
  }, 60_000);
});
