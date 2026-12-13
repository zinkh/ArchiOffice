-- Migration : durcissement issu de l'advisor sécurité Supabase (issue #768, lot 3)
--
-- Constat (advisor + lecture des droits en production) :
--  1. FACTURATION : la politique `own_tenant` de `tenants` est de type ALL et `authenticated` avait INSERT, UPDATE et
--     DELETE sur la table. Tout membre d'un cabinet pouvait, par l'API REST, se créditer des crédits IA
--     (ai_credit_balance_eur_cents), changer son abonnement (plan, pending_plan, stripe_*), lever une suspension, ou
--     supprimer la ligne de son cabinet. Le serveur Express (clé service_role) fait toutes les écritures légitimes ;
--     le client cloud d'Electron ne fait que LIRE `tenants` (cloudTenantPlan.ts, cloudLinkRoutes.ts). `authenticated`
--     garde donc SELECT, et perd toute écriture. `anon` perd tout.
--  2. Les fonctions de crédits IA (increment/deduct/reserve/settle/refresh) étaient exécutables par PUBLIC, anon et
--     authenticated. Seul le serveur (service_role) les appelle : l'exécution est retirée aux autres.
--  3. search_path mutable sur 11 fonctions : fixé à `public`.
--  4. Fonctions SECURITY DEFINER exécutables par anon : retiré. `authenticated` garde my_tenant_id(), my_tenant_ids()
--     et is_conversation_participant(), que les politiques RLS appellent. Les fonctions de déclencheur
--     (log_sync_change, knowledge_*) n'ont besoin d'EXECUTE pour personne : un déclencheur ne le vérifie qu'à sa création.
--
-- Hors de cette migration : « Leaked password protection » se règle dans le tableau de bord Supabase (Authentication,
-- Password security), pas en SQL. Les 23 tables « RLS activée sans politique » sont voulues : sans politique, seul
-- le serveur (service_role) y accède.
--
-- Idempotente. Chaque étape ignore ce qui n'existe pas (rôles Supabase, fonctions, table), pour que l'historique SQL
-- se rejoue aussi sur la base locale d'Electron et sur une installation neuve.

DO $$
DECLARE
  r record;
  has_anon boolean := EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon');
  has_auth boolean := EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated');
  has_service boolean := EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role');
BEGIN
  -- 1. tenants : lecture seule pour authenticated, rien pour anon.
  IF to_regclass('public.tenants') IS NOT NULL THEN
    IF has_anon THEN
      REVOKE ALL ON public.tenants FROM anon;
    END IF;
    IF has_auth THEN
      REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.tenants FROM authenticated;
    END IF;
  END IF;

  -- 2. Fonctions de crédits IA : serveur seulement.
  FOR r IN
    SELECT p.oid::regprocedure AS sig
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND p.proname IN ('increment_ai_credits', 'deduct_ai_credits', 'reserve_ai_credit', 'settle_ai_credit', 'refresh_monthly_ai_credits')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
    IF has_anon THEN EXECUTE format('REVOKE ALL ON FUNCTION %s FROM anon', r.sig); END IF;
    IF has_auth THEN EXECUTE format('REVOKE ALL ON FUNCTION %s FROM authenticated', r.sig); END IF;
    IF has_service THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', r.sig); END IF;
  END LOOP;

  -- 3. search_path fixé là où il ne l'est pas encore.
  FOR r IN
    SELECT p.oid::regprocedure AS sig
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND p.proname IN ('increment_ai_credits', 'deduct_ai_credits', 'is_conversation_participant', 'reserve_ai_credit',
                         'settle_ai_credit', 'refresh_monthly_ai_credits', 'document_sequence_seed', 'next_document_number',
                         'enregistrer_marche_subsequent', 'contact_merge_dedupe', 'merge_contacts')
       AND NOT EXISTS (SELECT 1 FROM unnest(coalesce(p.proconfig, '{}'::text[])) c WHERE c LIKE 'search_path=%')
  LOOP
    EXECUTE format('ALTER FUNCTION %s SET search_path = public', r.sig);
  END LOOP;

  -- 4a. Fonctions appelées par les politiques RLS : authenticated seulement.
  FOR r IN
    SELECT p.oid::regprocedure AS sig
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND p.proname IN ('my_tenant_id', 'my_tenant_ids', 'is_conversation_participant')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
    IF has_anon THEN EXECUTE format('REVOKE ALL ON FUNCTION %s FROM anon', r.sig); END IF;
    IF has_auth THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', r.sig); END IF;
    IF has_service THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', r.sig); END IF;
  END LOOP;

  -- 4b. Fonctions de déclencheur : exécution fermée à tous les rôles d'API.
  FOR r IN
    SELECT p.oid::regprocedure AS sig
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND p.proname IN ('log_sync_change', 'knowledge_remote_check_insert',
                         'knowledge_request_remote_removal_on_contribution_delete', 'knowledge_request_remote_removal_on_optout')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
    IF has_anon THEN EXECUTE format('REVOKE ALL ON FUNCTION %s FROM anon', r.sig); END IF;
    IF has_auth THEN EXECUTE format('REVOKE ALL ON FUNCTION %s FROM authenticated', r.sig); END IF;
  END LOOP;
END $$;
