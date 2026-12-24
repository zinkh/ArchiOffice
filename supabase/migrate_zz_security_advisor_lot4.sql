-- Migration : durcissement issu de l'advisor sécurité Supabase (lot 4, après migrate_zz_security_advisor_lot3.sql)
--
--  1. `merge_contacts` avait perdu son search_path : chaque CREATE OR REPLACE efface un réglage posé après coup par
--     ALTER FUNCTION. Il est désormais écrit dans la définition elle-même (migrate_merge_contacts.sql) ; l'ALTER
--     ci-dessous corrige les instances déjà migrées.
--  2. Bucket `uploads` : vide et utilisé nulle part dans le code, mais public, listable par tous, et ouvert en dépôt et
--     en suppression à toute personne connectée, quel que soit son cabinet. Politiques retirées, bucket privé.
--  3. `my_tenant_ids()` : appelée par aucune politique ni par le code, son exécution est retirée à `authenticated`.
--     NE PAS faire de même pour my_tenant_id() ni is_conversation_participant() : les politiques RLS les appellent avec
--     les droits de la personne connectée. Leurs alertes (lint 0029) sont acceptées.
--
-- Idempotente. Ignore ce qui n'existe pas (schéma storage, rôles, fonctions) : base locale d'Electron, instance neuve.

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT p.oid::regprocedure AS sig
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname IN ('merge_contacts', 'contact_merge_dedupe')
  LOOP
    EXECUTE format('ALTER FUNCTION %s SET search_path = public', r.sig);
  END LOOP;

  IF to_regclass('storage.objects') IS NOT NULL AND to_regclass('storage.buckets') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Anyone can read uploads" ON storage.objects;
    DROP POLICY IF EXISTS "Authenticated users can upload" ON storage.objects;
    DROP POLICY IF EXISTS "Authenticated users can delete own uploads" ON storage.objects;
    UPDATE storage.buckets SET public = false WHERE id = 'uploads';
  END IF;

  IF to_regprocedure('public.my_tenant_ids()') IS NOT NULL
     AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE EXECUTE ON FUNCTION public.my_tenant_ids() FROM PUBLIC, authenticated;
  END IF;
END $$;
