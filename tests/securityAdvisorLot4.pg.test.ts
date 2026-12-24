// supabase/migrate_zz_security_advisor_lot4.sql contre un VRAI Postgres : bucket `uploads` fermé, my_tenant_ids()
// retirée à authenticated, my_tenant_id() conservée, search_path de la fusion de contacts fixé.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

const hasPostgres = !!process.env.PGHOST;
const read = (file: string) => readFileSync(join(__dirname, '../supabase', file), 'utf8');

const SCHEMA = `
  DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  END $$;
  CREATE FUNCTION my_tenant_id() RETURNS uuid LANGUAGE sql AS 'SELECT NULL::uuid';
  CREATE FUNCTION my_tenant_ids() RETURNS SETOF uuid LANGUAGE sql AS 'SELECT NULL::uuid';
  GRANT EXECUTE ON FUNCTION my_tenant_id(), my_tenant_ids() TO authenticated;
  CREATE FUNCTION merge_contacts(p_tenant uuid) RETURNS void LANGUAGE sql AS 'SELECT 1';
`;
const STORAGE = `
  CREATE SCHEMA storage;
  CREATE TABLE storage.buckets (id text PRIMARY KEY, public boolean);
  CREATE TABLE storage.objects (bucket_id text, name text);
  ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
  INSERT INTO storage.buckets VALUES ('uploads', true), ('logos', true);
  CREATE POLICY "Anyone can read uploads" ON storage.objects FOR SELECT USING (bucket_id = 'uploads');
  CREATE POLICY "Authenticated users can upload" ON storage.objects FOR INSERT TO authenticated WITH CHECK (bucket_id = 'uploads');
  CREATE POLICY "Authenticated users can delete own uploads" ON storage.objects FOR DELETE TO authenticated USING (bucket_id = 'uploads');
`;

describe('migrate_merge_contacts.sql', () => {
  it('fixe le search_path dans la définition de chaque fonction', () => {
    const headers = read('migrate_merge_contacts.sql').match(/CREATE OR REPLACE FUNCTION[\s\S]*?AS \$\$/g) ?? [];
    expect(headers).toHaveLength(2);
    for (const header of headers) expect(header).toContain('SET search_path = public');
  });
});

describe.skipIf(!hasPostgres)('migrate_zz_security_advisor_lot4 : vrai Postgres', () => {
  it.each([['avec', true], ['sans', false]])('s\'applique deux fois %s schéma storage', async (_label, withStorage) => {
    const { Client } = await import('pg');
    const base = {
      host: process.env.PGHOST,
      port: process.env.PGPORT ? parseInt(process.env.PGPORT, 10) : 5432,
      user: process.env.PGUSER || 'postgres',
      password: process.env.PGPASSWORD || 'postgres',
    };
    const dbName = `advisor_lot4_test_${process.pid}_${Date.now()}`;
    const admin = new Client({ ...base, database: process.env.PGDATABASE || 'postgres' });
    await admin.connect();
    await admin.query(`CREATE DATABASE ${dbName}`);
    const db = new Client({ ...base, database: dbName });
    try {
      await db.connect();
      await db.query(SCHEMA);
      if (withStorage) await db.query(STORAGE);

      const sql = read('migrate_zz_security_advisor_lot4.sql');
      await db.query(sql);
      await db.query(sql);

      const { rows } = await db.query(`SELECT
        has_function_privilege('authenticated', 'my_tenant_ids()', 'EXECUTE') AS ids,
        has_function_privilege('authenticated', 'my_tenant_id()', 'EXECUTE') AS id,
        (SELECT proconfig::text FROM pg_proc WHERE proname = 'merge_contacts') AS config`);
      expect(rows[0]).toEqual({ ids: false, id: true, config: '{search_path=public}' });
      if (withStorage) {
        expect((await db.query('SELECT id, public FROM storage.buckets ORDER BY id')).rows)
          .toEqual([{ id: 'logos', public: true }, { id: 'uploads', public: false }]);
        expect((await db.query(`SELECT 1 FROM pg_policies WHERE schemaname = 'storage'`)).rows).toEqual([]);
      }
    } finally {
      await db.end().catch(() => {});
      await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
      await admin.end();
    }
  });
});
