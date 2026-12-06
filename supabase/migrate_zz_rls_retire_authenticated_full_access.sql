-- Migration : retire la politique RLS « Authenticated full access » (issue #768, P0)
--
-- Constat (base de production, 28/11/2026) : 33 tables du schéma public portaient, EN PLUS de
-- `tenant_isolation` (tenant_id = my_tenant_id()), une politique `Authenticated full access` pour le rôle
-- `authenticated` avec USING (true) / WITH CHECK (true). Les politiques permissives se combinent par OU :
-- `true` l'emporte, l'isolation entre cabinets était inopérante pour toute requête passant directement par
-- l'API REST Supabase avec une session valide (un utilisateur du cabinet A lisait et modifiait les projets,
-- factures, contacts et réglages des autres cabinets). Cette politique n'est dans aucun fichier du dépôt :
-- elle avait été créée à la main sur le projet cloud. Sur une base issue du dépôt (client Electron, nouvelle
-- instance), cette migration ne trouve rien à retirer.
--
-- Ce que fait la migration :
--  1. supprime toute politique `Authenticated full access` à USING (true) du schéma public ; l'isolation
--     repose alors sur `tenant_isolation`, déjà présente sur chacune de ces tables ;
--  2. retire à `anon` tout droit sur ces tables, et à `authenticated` les droits qui ne passent pas par la
--     RLS (TRUNCATE, TRIGGER, REFERENCES). Le DML (SELECT, INSERT, UPDATE, DELETE) de `authenticated` reste
--     accordé : la synchronisation du client Electron en dépend, la RLS le cloisonne par cabinet ;
--
-- Volontairement HORS de cette migration : la fermeture des colonnes de secrets de `settings` (mot de passe
-- SMTP, jetons OAuth, clés d'API) à `authenticated`. Le client Electron synchronise `settings` avec le cloud
-- sous le rôle `authenticated` (select('*') puis upsert de la ligne complète, server/cloudSync.ts) : la
-- fermer maintenant casserait cette synchronisation. Après cette migration, ces secrets ne sont plus lisibles
-- que par les membres du cabinet qui les porte, plus par les autres cabinets. Leur chiffrement au repos et le
-- retrait de leur lecture directe (issue #768, P0 n°2) font l'objet d'un lot séparé.
--
-- Le frontend n'interroge aucune de ces tables avec le client Supabase (seul le temps réel de `messages`
-- l'utilise, hors périmètre). Idempotente. Sans effet si les rôles `anon` / `authenticated` n'existent pas.

DO $$
DECLARE
  r record;
  has_anon boolean := EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon');
  has_auth boolean := EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated');
  tables text[] := ARRAY[]::text[];
BEGIN
  -- 1. Politiques larges
  FOR r IN
    SELECT schemaname, tablename
      FROM pg_policies
     WHERE schemaname = 'public'
       AND policyname = 'Authenticated full access'
       AND qual = 'true'
  LOOP
    tables := array_append(tables, r.tablename);
    EXECUTE format('DROP POLICY %I ON %I.%I', 'Authenticated full access', r.schemaname, r.tablename);
  END LOOP;

  -- 2. Droits qui ne passent pas par la RLS (uniquement sur les tables concernées)
  FOR i IN 1 .. coalesce(array_length(tables, 1), 0) LOOP
    IF has_anon THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM anon', tables[i]);
    END IF;
    IF has_auth THEN
      EXECUTE format('REVOKE TRUNCATE, TRIGGER, REFERENCES ON public.%I FROM authenticated', tables[i]);
    END IF;
  END LOOP;

  RAISE NOTICE 'Authenticated full access retirée de % table(s) : %', coalesce(array_length(tables, 1), 0), tables;
END $$;
