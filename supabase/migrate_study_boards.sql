-- Tableaux d'étude d'une affaire : surface libre (images, textes, notes, formes, flèches).
--
-- La scène (éléments et flèches) vit dans `scene` (jsonb, voir src/lib/studyBoard.ts). Les images ne sont pas
-- recopiées : un élément référence une inspiration ou un croquis de l'affaire. `revision` sert à la concurrence
-- optimiste (409 DOC_STALE). Additive et rejouable.

CREATE TABLE IF NOT EXISTS study_boards (
  id          TEXT PRIMARY KEY,
  tenant_id   UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title       TEXT NOT NULL,
  scene       JSONB NOT NULL DEFAULT '{"version":1,"nodes":[],"edges":[]}'::jsonb,
  revision    INTEGER NOT NULL DEFAULT 1,
  created_by  TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_study_boards_tenant_project ON study_boards (tenant_id, project_id);

ALTER TABLE study_boards ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON study_boards;
CREATE POLICY tenant_isolation ON study_boards
  FOR ALL USING (tenant_id = my_tenant_id());

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.study_boards TO service_role';
  END IF;
END $$;
