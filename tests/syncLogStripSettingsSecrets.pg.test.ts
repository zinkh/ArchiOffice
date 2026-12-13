// supabase/migrate_zz_sync_log_strip_settings_secrets.sql (issue #768, lot 2a) contre un VRAI Postgres :
// le déclencheur log_sync_change ne recopie plus les secrets de settings, l'historique est purgé, et les autres
// tables gardent leur ligne complète. Ignoré sans PGHOST, exécuté par la CI.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const hasPostgres = !!process.env.PGHOST;
const A = '00000000-0000-0000-0000-00000000000a';

const SCHEMA = `
  DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  END $$;
  CREATE TABLE sync_log (id bigserial PRIMARY KEY, tenant_id uuid NOT NULL, table_name text NOT NULL,
    row_id text NOT NULL, op text NOT NULL, row_data jsonb);
  GRANT ALL ON sync_log TO anon, authenticated;
  CREATE TABLE settings (id text PRIMARY KEY, tenant_id uuid NOT NULL, agency_name text, smtp_host text,
    smtp_pass text, zoho_refresh_token text, ragic_api_key text);
  CREATE TABLE contacts (id text PRIMARY KEY, tenant_id uuid NOT NULL, name text, smtp_pass text);
  CREATE FUNCTION log_sync_change() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
  BEGIN
    INSERT INTO sync_log (tenant_id, table_name, row_id, op, row_data)
    VALUES (NEW.tenant_id, TG_TABLE_NAME, NEW.id, TG_OP, to_jsonb(NEW));
    RETURN NEW;
  END; $f$;
`;

describe.skipIf(!hasPostgres)('migrate_zz_sync_log_strip_settings_secrets : sync_log sur un vrai Postgres', () => {
  it('purge l\'historique, ne journalise plus les secrets de settings, garde les autres tables intactes, et reste rejouable', async () => {
    const { Client, Pool } = await import('pg');
    const base = {
      host: process.env.PGHOST,
      port: process.env.PGPORT ? parseInt(process.env.PGPORT, 10) : 5432,
      user: process.env.PGUSER || 'postgres',
      password: process.env.PGPASSWORD || 'postgres',
    };
    const dbName = `sync_log_strip_test_${process.pid}_${Date.now()}`;
    const admin = new Client({ ...base, database: process.env.PGDATABASE || 'postgres' });
    await admin.connect();
    await admin.query(`CREATE DATABASE ${dbName}`);
    const pool = new Pool({ ...base, database: dbName, max: 4 });
    pool.on('error', () => {});
    pool.on('connect', client => { client.on('error', () => {}); });
    try {
      await pool.query(SCHEMA);
      await pool.query(`
        CREATE TRIGGER trg_log_sync_change AFTER INSERT OR UPDATE ON settings FOR EACH ROW EXECUTE FUNCTION log_sync_change();
        CREATE TRIGGER trg_log_sync_change AFTER INSERT OR UPDATE ON contacts FOR EACH ROW EXECUTE FUNCTION log_sync_change();
        INSERT INTO settings VALUES ('s1', '${A}', 'Cabinet A', 'smtp.a', 'ancien-secret', 'rt-ancien', 'key-ancienne');
        INSERT INTO contacts VALUES ('c1', '${A}', 'Contact', 'valeur-metier');
      `);
      const avant = await pool.query(`SELECT row_data FROM sync_log WHERE table_name = 'settings'`);
      expect(avant.rows[0].row_data.smtp_pass).toBe('ancien-secret');

      const sql = readFileSync(join(__dirname, '../supabase/migrate_zz_sync_log_strip_settings_secrets.sql'), 'utf8');
      await pool.query(sql);
      await pool.query(sql); // rejouable

      // Historique purgé, colonnes non secrètes conservées.
      const histo = await pool.query(`SELECT row_data FROM sync_log WHERE table_name = 'settings'`);
      expect(histo.rows[0].row_data).toMatchObject({ agency_name: 'Cabinet A', smtp_host: 'smtp.a' });
      for (const k of ['smtp_pass', 'zoho_refresh_token', 'ragic_api_key']) expect(histo.rows[0].row_data).not.toHaveProperty(k);

      // Nouvelles écritures : plus de secrets pour settings, ligne complète pour les autres tables.
      await pool.query(`UPDATE settings SET smtp_pass = 'nouveau-secret', agency_name = 'Cabinet A bis' WHERE id = 's1'`);
      const apres = await pool.query(`SELECT row_data FROM sync_log WHERE table_name = 'settings' ORDER BY id DESC LIMIT 1`);
      expect(apres.rows[0].row_data.agency_name).toBe('Cabinet A bis');
      expect(apres.rows[0].row_data).not.toHaveProperty('smtp_pass');
      await pool.query(`UPDATE contacts SET name = 'Contact 2' WHERE id = 'c1'`);
      const contact = await pool.query(`SELECT row_data FROM sync_log WHERE table_name = 'contacts' ORDER BY id DESC LIMIT 1`);
      expect(contact.rows[0].row_data.smtp_pass).toBe('valeur-metier');

      // Droits : anon n'a plus rien, authenticated ne peut que lire.
      const priv = await pool.query(`
        SELECT grantee, string_agg(privilege_type, ',' ORDER BY privilege_type) AS p
          FROM information_schema.role_table_grants
         WHERE table_name = 'sync_log' AND grantee IN ('anon', 'authenticated') GROUP BY grantee`);
      const byRole = Object.fromEntries(priv.rows.map((r: any) => [r.grantee, r.p]));
      expect(byRole.anon).toBeUndefined();
      expect(byRole.authenticated).toBe('SELECT');
    } finally {
      await pool.end().catch(() => {});
      await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`).catch(() => {});
      await admin.end().catch(() => {});
    }
  }, 60_000);
});
