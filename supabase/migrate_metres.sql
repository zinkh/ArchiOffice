-- ============================================================
-- MIGRATION : métrés sur plans PDF (pages calées, postes, formes)
-- ============================================================
--
--   - metre_pages  : une page de plan PDF utilisée pour mesurer, avec son calage ;
--   - metre_postes : ce qu'on mesure (« Parquet chêne »), une couleur, un type ;
--   - metre_formes : les contours, tracés et points d'un poste sur une page.
--
-- Les quantités ne sont PAS stockées : elles se recalculent de la géométrie
-- (src/lib/metreGeometrie.ts). Tables séparées du document DPGF, pour que son
-- enregistrement automatique ne les écrase pas. Accès par le serveur seul
-- (service_role) ; hors SYNC_TABLES (pas de synchronisation desktop).

CREATE TABLE IF NOT EXISTS metre_pages (
  id                UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  tenant_id         UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  project_id        TEXT NOT NULL,
  -- Fichier d'origine : un plan (plans.id) ou un document (documents.id). Pas de
  -- clé étrangère : supprimer le fichier ne doit pas effacer les mesures.
  source_type       TEXT NOT NULL CHECK (source_type IN ('plan', 'document')),
  source_id         TEXT NOT NULL,
  page_number       INTEGER NOT NULL DEFAULT 1 CHECK (page_number >= 1),
  nom               TEXT NOT NULL,
  -- Dimensions de la page en unités PDF (viewport à l'échelle 1, rotation comprise).
  largeur           DOUBLE PRECISION NOT NULL CHECK (largeur > 0),
  hauteur           DOUBLE PRECISION NOT NULL CHECK (hauteur > 0),
  calage            JSONB,
  metres_par_unite  DOUBLE PRECISION CHECK (metres_par_unite IS NULL OR metres_par_unite > 0),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (id, tenant_id, project_id),
  UNIQUE (tenant_id, project_id, source_type, source_id, page_number),
  FOREIGN KEY (project_id, tenant_id) REFERENCES projects(id, tenant_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS metre_postes (
  id          UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  tenant_id   UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  project_id  TEXT NOT NULL,
  -- Repère affiché sur les plans (M01, M02...), attribué par le serveur.
  numero      INTEGER NOT NULL CHECK (numero >= 1),
  nom         TEXT NOT NULL,
  type        TEXT NOT NULL CHECK (type IN ('surface', 'lineaire', 'comptage')),
  couleur     TEXT NOT NULL CHECK (couleur ~ '^#[0-9a-fA-F]{6}$'),
  -- Poste linéaire seulement : longueur x hauteur = surface de mur.
  hauteur     DOUBLE PRECISION CHECK (hauteur IS NULL OR (hauteur > 0 AND type = 'lineaire')),
  coefficient DOUBLE PRECISION NOT NULL DEFAULT 1 CHECK (coefficient > 0),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (id, tenant_id, project_id),
  UNIQUE (tenant_id, project_id, numero),
  FOREIGN KEY (project_id, tenant_id) REFERENCES projects(id, tenant_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS metre_formes (
  id          UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  tenant_id   UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  project_id  TEXT NOT NULL,
  poste_id    UUID NOT NULL,
  page_id     UUID NOT NULL,
  nature      TEXT NOT NULL DEFAULT 'ajout' CHECK (nature IN ('ajout', 'deduction')),
  points      JSONB NOT NULL,
  -- Hauteur propre à une ouverture d'un poste linéaire.
  hauteur     DOUBLE PRECISION CHECK (hauteur IS NULL OR hauteur > 0),
  libelle     TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (poste_id, tenant_id, project_id) REFERENCES metre_postes(id, tenant_id, project_id) ON DELETE CASCADE,
  FOREIGN KEY (page_id, tenant_id, project_id) REFERENCES metre_pages(id, tenant_id, project_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_metre_formes_project ON metre_formes(tenant_id, project_id);
CREATE INDEX IF NOT EXISTS idx_metre_formes_poste ON metre_formes(poste_id, tenant_id, project_id);
CREATE INDEX IF NOT EXISTS idx_metre_formes_page ON metre_formes(page_id, tenant_id, project_id);

ALTER TABLE metre_pages  ENABLE ROW LEVEL SECURITY;
ALTER TABLE metre_postes ENABLE ROW LEVEL SECURITY;
ALTER TABLE metre_formes ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE metre_pages, metre_postes, metre_formes FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE metre_pages, metre_postes, metre_formes FROM authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE metre_pages, metre_postes, metre_formes TO service_role;
  END IF;
END
$$;
