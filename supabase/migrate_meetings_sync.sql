-- `meetings` rejoint la synchronisation cloud <-> local (server/syncTables.ts) et le journal `sync_log`.
--
-- Constat (incident SELIA, 11/12/2026) : `meetings` n'avait pas les déclencheurs de migrate_add_sync_infra.sql
-- (la table a été créée après, par migrate_add_meetings.sql) : aucune entrée dans `sync_log`, donc aucune trace
-- pour retrouver une réunion modifiée ou supprimée, et un poste Electron lié au cloud ne la recevait pas.
--
-- `meetings.updated_at` existait mais sans valeur par défaut et nullable : on la remplit et on lui donne un défaut,
-- le déclencheur touch_updated_at la tient ensuite à jour (condition du filigrane de synchronisation).
-- Additive et rejouable. Doit rester en regard de server/syncTables.ts (voir l'en-tête de migrate_add_sync_infra.sql).

UPDATE meetings SET updated_at = COALESCE(created_at, now()) WHERE updated_at IS NULL;
ALTER TABLE meetings ALTER COLUMN updated_at SET DEFAULT now();

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'touch_updated_at') THEN
    EXECUTE 'DROP TRIGGER IF EXISTS trg_touch_updated_at ON meetings';
    EXECUTE 'CREATE TRIGGER trg_touch_updated_at BEFORE UPDATE ON meetings '
         || 'FOR EACH ROW EXECUTE FUNCTION touch_updated_at()';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'log_sync_change') THEN
    EXECUTE 'DROP TRIGGER IF EXISTS trg_log_sync_change ON meetings';
    EXECUTE 'CREATE TRIGGER trg_log_sync_change AFTER INSERT OR UPDATE OR DELETE ON meetings '
         || 'FOR EACH ROW EXECUTE FUNCTION log_sync_change()';
  END IF;
END;
$$;
