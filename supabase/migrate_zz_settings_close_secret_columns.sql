-- Migration : ferme les colonnes de secrets de `settings` à `authenticated` (issue #768, P0 n°2, lot 2b)
--
-- ⚠ À APPLIQUER SEULEMENT APRÈS la publication du client Electron qui ne transporte plus ces colonnes
-- (server/settingsSecrets.ts, cloudSync.ts, initialImport.ts) et la mise à jour des postes. Appliquée avant,
-- elle ferait échouer l'import initial (select *) et la synchronisation de `settings` des anciens postes.
--
-- Constat : le serveur Express masque les secrets à la lecture et ne les réserve qu'aux administrateurs, mais
-- tout membre d'un cabinet pouvait encore les lire, et les réécrire, par l'API REST de Supabase, qui ne passe pas
-- par Express. Le lot 1 a cloisonné les cabinets entre eux ; ce lot ferme l'accès DIRECT aux secrets, y compris
-- pour le cabinet qui les porte. Le serveur Express (clé service_role) n'est pas concerné.
--
-- Ce que fait la migration :
--  1. crée get_settings_for_sync() : renvoie la ligne `settings` du cabinet de l'appelant SANS les 12 colonnes de
--     secrets. C'est ce que lit désormais l'import initial d'Electron, puisque select * est refusé ;
--  2. retire à `authenticated` SELECT, INSERT et UPDATE sur `settings`, puis les rend colonne par colonne pour
--     toutes les colonnes qui ne sont pas des secrets. DELETE reste accordé (la RLS le cloisonne).
--
-- ⚠ Une colonne ajoutée plus tard à `settings` N'EST PAS accordée automatiquement à `authenticated` : la
-- synchronisation d'Electron échouerait dessus (permission denied). Toute migration qui ajoute une colonne non
-- secrète à `settings` doit finir par : GRANT SELECT (col), INSERT (col), UPDATE (col) ON settings TO authenticated;
-- Une colonne de secret s'ajoute en revanche à server/settingsSecrets.ts et à cette liste. Idempotente.

-- plpgsql et non sql : le corps n'est vérifié qu'à l'appel, donc la migration se rejoue aussi sur une base neuve
-- où my_tenant_id() n'existe pas encore au moment où ce fichier passe.
CREATE OR REPLACE FUNCTION get_settings_for_sync() RETURNS SETOF jsonb
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path TO 'public'
AS $$
BEGIN
  RETURN QUERY
  SELECT to_jsonb(s) - ARRAY[
    'smtp_pass', 'zoho_client_secret', 'zoho_refresh_token', 'zoho_books_refresh_token',
    'zoho_sign_refresh_token', 'docuseal_api_key', 'firma_workspace_api_key', 'ragic_api_key',
    'odoo_api_key', 'superpdp_client_secret', 'chorus_pro_piste_client_secret',
    'chorus_pro_technical_password'
  ]
  FROM settings s
  WHERE s.tenant_id = my_tenant_id();
END;
$$;

DO $$
DECLARE
  open_cols text;
BEGIN
  IF to_regclass('public.settings') IS NULL THEN RETURN; END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    -- Déjà retiré en production par le lot 1 ; répété ici pour qu'une base qui ne l'a pas reçu soit fermée aussi.
    REVOKE ALL ON public.settings FROM anon;
    REVOKE ALL ON FUNCTION get_settings_for_sync() FROM PUBLIC, anon;
  ELSE
    REVOKE ALL ON FUNCTION get_settings_for_sync() FROM PUBLIC;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    GRANT EXECUTE ON FUNCTION get_settings_for_sync() TO authenticated;

    REVOKE SELECT, INSERT, UPDATE ON public.settings FROM authenticated;
    SELECT string_agg(quote_ident(column_name), ', ' ORDER BY ordinal_position)
      INTO open_cols
      FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'settings'
       AND column_name NOT IN (
         'smtp_pass', 'zoho_client_secret', 'zoho_refresh_token', 'zoho_books_refresh_token',
         'zoho_sign_refresh_token', 'docuseal_api_key', 'firma_workspace_api_key', 'ragic_api_key',
         'odoo_api_key', 'superpdp_client_secret', 'chorus_pro_piste_client_secret',
         'chorus_pro_technical_password'
       );
    IF open_cols IS NOT NULL THEN
      EXECUTE format(
        'GRANT SELECT (%1$s), INSERT (%1$s), UPDATE (%1$s) ON public.settings TO authenticated', open_cols);
    END IF;
  END IF;
END $$;
