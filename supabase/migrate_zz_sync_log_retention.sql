-- Migration : rétention de `sync_log` et compaction par ligne (issue #768, suite du lot 3)
--
-- Constat (production) : `sync_log` pesait 645 Mo, soit l'essentiel de la base. Le déclencheur `log_sync_change()`
-- y recopie la ligne ENTIÈRE à chaque écriture (`to_jsonb(NEW)`), et `dpgfs` pèse environ 103 ko par version :
-- chaque enregistrement automatique du document CCTP / DPGF ajoutait donc 100 ko, sans aucune purge.
--
-- Deux fonctions, appelées par le serveur Express (service_role) uniquement :
--  1. purge_sync_log(p_days) : supprime les entrées plus vieilles que p_days jours (30 par défaut côté serveur).
--     Un poste Electron lié au cloud relit `sync_log` depuis son filigrane ; s'il reste hors ligne plus longtemps
--     que la rétention, il doit refaire un import initial.
--  2. compact_sync_log_row(tenant, table, row) : ne garde que la DERNIÈRE entrée d'une ligne. Appelée quand une version
--     du DPGF est figée (nouvel indice) : l'historique intermédiaire des autosauvegardes n'a plus d'utilité,
--     le poste qui rejoue la file n'a besoin que de l'état final.
--
-- Le Postgres local d'Electron a le même déclencheur et donc le même problème (sa `sync_log` n'est jamais relue :
-- la file d'envoi du poste est `_local_pending_push`). Le serveur y applique les mêmes requêtes directement par `pg`
-- (server/syncLogRetention.ts), sans dépendre de cette migration.
--
-- Idempotente et rejouable sur une installation neuve : plpgsql (corps non validé à la création).

CREATE OR REPLACE FUNCTION purge_sync_log(p_days integer DEFAULT 30)
RETURNS bigint
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_deleted bigint;
BEGIN
  IF p_days IS NULL OR p_days < 1 THEN
    RAISE EXCEPTION 'p_days doit être au moins 1';
  END IF;
  DELETE FROM sync_log WHERE logged_at < now() - make_interval(days => p_days);
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END;
$$;

CREATE OR REPLACE FUNCTION compact_sync_log_row(p_tenant_id uuid, p_table_name text, p_row_id text)
RETURNS bigint
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_deleted bigint;
BEGIN
  DELETE FROM sync_log s
   WHERE s.tenant_id = p_tenant_id
     AND s.table_name = p_table_name
     AND s.row_id = p_row_id
     AND s.id < (SELECT max(m.id) FROM sync_log m
                  WHERE m.tenant_id = p_tenant_id AND m.table_name = p_table_name AND m.row_id = p_row_id);
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END;
$$;

-- Serveur seulement : jamais exécutables par les rôles d'API.
DO $$
DECLARE
  r record;
  has_anon boolean := EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon');
  has_auth boolean := EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated');
  has_service boolean := EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role');
BEGIN
  FOR r IN
    SELECT p.oid::regprocedure AS sig
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname IN ('purge_sync_log', 'compact_sync_log_row')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
    IF has_anon THEN EXECUTE format('REVOKE ALL ON FUNCTION %s FROM anon', r.sig); END IF;
    IF has_auth THEN EXECUTE format('REVOKE ALL ON FUNCTION %s FROM authenticated', r.sig); END IF;
    IF has_service THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', r.sig); END IF;
  END LOOP;
END $$;
