-- Migration : le journal de synchronisation ne recopie plus les secrets de `settings` (issue #768, P0 n°2, lot 2a)
--
-- Constat (base de production, 05/12/2026) : le déclencheur log_sync_change() copie la ligne entière dans
-- sync_log.row_data. Pour `settings`, cela recopiait à chaque modification le mot de passe SMTP, les jetons et
-- secrets OAuth Zoho, les clés Ragic, Odoo, etc. : 48 copies historiques, dont plusieurs avec un mot de passe
-- SMTP non vide, lisibles par tous les membres du cabinet (politique sync_log_select_own_tenant) même quand la
-- colonne d'origine est protégée. Fermer les colonnes de `settings` sans purger ce journal aurait été vain.
--
-- Ce que fait la migration :
--  1. log_sync_change() retire les clés de secrets de row_data quand la table est `settings` ;
--  2. purge ces clés de toutes les lignes `settings` déjà présentes dans sync_log ;
--  3. retire à `anon` tout droit sur sync_log, et à `authenticated` tout sauf SELECT (les déclencheurs sont
--     SECURITY DEFINER, le client Electron ne fait que lire ce journal).
--
-- Sans risque pour la synchronisation : une entrée sans clés de secrets, rejouée en upsert sur le poste, laisse
-- les secrets locaux intacts. La fermeture des colonnes elle-même (REVOKE sur settings) est un lot distinct,
-- à publier avec la mise à jour du client Electron. Si une colonne de secret est ajoutée à `settings`, l'ajouter
-- ici ET dans server/routes/settings.ts (SECRET_COLS). Idempotente.

CREATE OR REPLACE FUNCTION log_sync_change() RETURNS trigger
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO 'public'
AS $$
DECLARE
  v_tenant_id uuid;
  v_row jsonb;
BEGIN
  v_tenant_id := COALESCE(NEW.tenant_id, OLD.tenant_id);
  IF v_tenant_id IS NULL THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  v_row := CASE WHEN TG_OP = 'DELETE' THEN NULL ELSE to_jsonb(NEW) END;
  IF TG_TABLE_NAME = 'settings' AND v_row IS NOT NULL THEN
    v_row := v_row - ARRAY[
      'smtp_pass', 'zoho_client_secret', 'zoho_refresh_token', 'zoho_books_refresh_token',
      'zoho_sign_refresh_token', 'docuseal_api_key', 'firma_workspace_api_key', 'ragic_api_key',
      'odoo_api_key', 'superpdp_client_secret', 'chorus_pro_piste_client_secret',
      'chorus_pro_technical_password'
    ];
  END IF;

  INSERT INTO sync_log (tenant_id, table_name, row_id, op, row_data)
  VALUES (v_tenant_id, TG_TABLE_NAME, COALESCE(NEW.id, OLD.id)::text, TG_OP, v_row);
  RETURN COALESCE(NEW, OLD);
END;
$$;

DO $$
BEGIN
  IF to_regclass('public.sync_log') IS NOT NULL THEN
    UPDATE sync_log
       SET row_data = row_data - ARRAY[
         'smtp_pass', 'zoho_client_secret', 'zoho_refresh_token', 'zoho_books_refresh_token',
         'zoho_sign_refresh_token', 'docuseal_api_key', 'firma_workspace_api_key', 'ragic_api_key',
         'odoo_api_key', 'superpdp_client_secret', 'chorus_pro_piste_client_secret',
         'chorus_pro_technical_password'
       ]
     WHERE table_name = 'settings' AND row_data IS NOT NULL;

    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
      REVOKE ALL ON sync_log FROM anon;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
      REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON sync_log FROM authenticated;
    END IF;
  END IF;
END $$;
