-- ============================================================
-- MIGRATION : ouvrages exécutés extraits des DOE
-- Un ouvrage est PROPOSÉ par la lecture d'un document du DOE (statut `propose`), puis validé ou rejeté par
-- une personne. Validé, il peut être lié à un article de la bibliothèque d'ouvrages (articles_type) ou en
-- créer un (origine `import`, source `doe:<affaire>`). Rien n'entre dans la bibliothèque sans validation.
-- ============================================================
CREATE TABLE IF NOT EXISTS doe_ouvrages (
  id              UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  tenant_id       UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  project_id      TEXT REFERENCES projects(id) ON DELETE CASCADE NOT NULL,
  document_id     TEXT REFERENCES documents(id) ON DELETE CASCADE,
  -- Même convention que doe_requests.entreprise_key (contact_id du lot, à défaut le nom).
  entreprise_key  TEXT NOT NULL,
  entreprise_nom  TEXT,
  designation     TEXT NOT NULL,
  unite           TEXT,
  quantite        NUMERIC,
  localisation    TEXT,
  marque          TEXT,
  reference       TEXT,
  caracteristiques TEXT,
  garantie        TEXT,
  source_page     TEXT,
  statut          TEXT NOT NULL DEFAULT 'propose' CHECK (statut IN ('propose', 'valide', 'rejete')),
  article_id      TEXT REFERENCES articles_type(id) ON DELETE SET NULL,
  validated_by    UUID,
  validated_at    TIMESTAMPTZ,
  created_at      TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_doe_ouvrages_project  ON doe_ouvrages(tenant_id, project_id, statut);
CREATE INDEX IF NOT EXISTS idx_doe_ouvrages_document ON doe_ouvrages(tenant_id, document_id);
CREATE INDEX IF NOT EXISTS idx_doe_ouvrages_article  ON doe_ouvrages(tenant_id, article_id);

ALTER TABLE doe_ouvrages ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON doe_ouvrages;
CREATE POLICY tenant_isolation ON doe_ouvrages USING (tenant_id = my_tenant_id());
