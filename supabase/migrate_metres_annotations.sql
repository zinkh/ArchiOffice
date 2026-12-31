-- Annotations posées sur les pages de plan des métrés : texte, flèche, cote libre, cadre.
-- Elles n'entrent dans aucune quantité. Mêmes règles d'accès que les autres tables metre_*
-- (serveur seul) ; supprimer la page emporte ses annotations.
CREATE TABLE IF NOT EXISTS metre_annotations (
  id          UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  tenant_id   UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  project_id  TEXT NOT NULL,
  page_id     UUID NOT NULL,
  type        TEXT NOT NULL CHECK (type IN ('texte', 'fleche', 'cote', 'cadre')),
  points      JSONB NOT NULL,
  texte       TEXT,
  couleur     TEXT NOT NULL CHECK (couleur ~ '^#[0-9a-fA-F]{6}$'),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (page_id, tenant_id, project_id) REFERENCES metre_pages(id, tenant_id, project_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_metre_annotations_project ON metre_annotations(tenant_id, project_id);
CREATE INDEX IF NOT EXISTS idx_metre_annotations_page ON metre_annotations(page_id, tenant_id, project_id);

ALTER TABLE metre_annotations ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE metre_annotations FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE metre_annotations FROM authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE metre_annotations TO service_role;
  END IF;
END
$$;
