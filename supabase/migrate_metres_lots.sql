-- ============================================================
-- MIGRATION : rattachement d'un poste de métré à un lot de l'affaire
-- ============================================================
-- Facultatif. Supprimer un lot garde le poste et ses mesures (le rattachement
-- repasse à NULL). Après supabase/migrate_metres.sql.

ALTER TABLE metre_postes ADD COLUMN IF NOT EXISTS lot_id TEXT;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'metre_postes_lot_fk') THEN
    ALTER TABLE metre_postes ADD CONSTRAINT metre_postes_lot_fk
      FOREIGN KEY (lot_id, tenant_id) REFERENCES project_lots(id, tenant_id) ON DELETE SET NULL (lot_id);
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS idx_metre_postes_lot ON metre_postes(lot_id, tenant_id);
