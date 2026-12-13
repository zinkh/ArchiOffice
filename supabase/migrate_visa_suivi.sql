-- ============================================================
-- MIGRATION : suivi des VISA (remplace le tableau Excel « Suivi VISA »)
-- ============================================================
--
-- Une fiche VISA par envoi d'une entreprise pour un lot ; chaque fiche porte
-- plusieurs documents (lignes), chacun avec son indice, son état de visa et un
-- fichier facultatif. Un nouvel indice d'un document est une NOUVELLE ligne :
-- l'historique est conservé, le récapitulatif montre le dernier indice.
--
--   - visas            : complétée (entreprise, numéro d'envoi, dates). Aucune
--                        colonne n'est supprimée ni renommée : les fiches
--                        existantes restent valides telles quelles ;
--   - visa_documents   : les lignes de documents d'une fiche ;
--   - visa_a_fournir   : les documents encore attendus d'un lot.
--
-- À ne pas confondre avec doe_visas (avis du DOE, autre mécanisme).

-- ------------------------------------------------------------
-- 1. visas : colonnes de suivi
-- ------------------------------------------------------------
ALTER TABLE visas ADD COLUMN IF NOT EXISTS entreprise_nom   TEXT;
-- Même convention que doe_visas.entreprise_key : l'identifiant du contact, à
-- défaut le nom normalisé. Fige l'entreprise de la fiche (instantané).
ALTER TABLE visas ADD COLUMN IF NOT EXISTS entreprise_key   TEXT;
ALTER TABLE visas ADD COLUMN IF NOT EXISTS contact_id       TEXT;
-- 1, 2, 3... par affaire, lot et entreprise. NULL pour une fiche d'avant.
ALTER TABLE visas ADD COLUMN IF NOT EXISTS numero_envoi     INTEGER;
ALTER TABLE visas ADD COLUMN IF NOT EXISTS date_reception   DATE;
ALTER TABLE visas ADD COLUMN IF NOT EXISTS date_visa        DATE;
-- Empreinte d'une fiche issue de l'import Excel : un second import ne la
-- recrée pas.
ALTER TABLE visas ADD COLUMN IF NOT EXISTS import_key       TEXT;

-- Cible des clés étrangères composites (une ligne ne peut pas pointer vers la
-- fiche d'un autre cabinet), comme project_lots_id_tenant_id_key.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'visas_id_tenant_id_key') THEN
    ALTER TABLE visas ADD CONSTRAINT visas_id_tenant_id_key UNIQUE (id, tenant_id);
  END IF;
END $$;

-- Le lot d'une fiche appartient au même cabinet. NOT VALID : appliquée aux
-- écritures à venir sans relire (ni modifier) l'existant. Un lot supprimé
-- détache la fiche (lot_id seul), il ne l'emporte pas.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'visas_lot_tenant_fkey') THEN
    ALTER TABLE visas ADD CONSTRAINT visas_lot_tenant_fkey
      FOREIGN KEY (lot_id, tenant_id) REFERENCES project_lots(id, tenant_id)
      ON DELETE SET NULL (lot_id) DEFERRABLE NOT VALID;
  END IF;
END $$;

-- Un seul numéro d'envoi par affaire, lot et entreprise. Réserve le numéro par
-- l'insertion de la ligne (nouvel essai sur 23505 côté serveur).
CREATE UNIQUE INDEX IF NOT EXISTS visas_envoi_idx
  ON visas(tenant_id, project_id, COALESCE(lot_id, ''), COALESCE(entreprise_key, ''), numero_envoi)
  WHERE numero_envoi IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS visas_import_key_idx
  ON visas(tenant_id, project_id, import_key) WHERE import_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_visas_lot ON visas(tenant_id, project_id, lot_id);

-- La politique « Authenticated full access » (USING true) annulait
-- tenant_isolation : tout compte connecté lisait et écrivait les visas de tous
-- les cabinets par l'API Supabase directe. Le serveur (service_role) n'en
-- dépend pas.
DROP POLICY IF EXISTS "Authenticated full access" ON visas;

-- ------------------------------------------------------------
-- 2. visa_documents : les documents d'une fiche
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS visa_documents (
  id             UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  tenant_id      UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  project_id     TEXT NOT NULL,
  visa_id        TEXT NOT NULL,
  -- 'dossier_technique' | 'plan' | 'autre'
  type           TEXT NOT NULL DEFAULT 'dossier_technique'
                 CHECK (type IN ('dossier_technique', 'plan', 'autre')),
  designation    TEXT NOT NULL,
  -- Émetteur ou fabricant.
  emetteur       TEXT,
  indice         TEXT,
  date_document  DATE,
  date_reception DATE,
  nb_exemplaires INTEGER CHECK (nb_exemplaires IS NULL OR nb_exemplaires >= 0),
  -- en_attente | V (visé sans observation) | VO (visé avec observation)
  -- | R (refusé) | SO (sans objet)
  etat           TEXT NOT NULL DEFAULT 'en_attente'
                 CHECK (etat IN ('en_attente', 'V', 'VO', 'R', 'SO')),
  observations   TEXT,
  -- Fichier joint (ligne de documents, resource_type = 'visa_documents').
  document_id    TEXT REFERENCES documents(id) ON DELETE SET NULL,
  -- Identifie la SUITE d'indices d'un même document (lot, entreprise, type,
  -- désignation, émetteur normalisés) : un nouvel indice = même suite_key.
  suite_key      TEXT NOT NULL,
  position       INTEGER NOT NULL DEFAULT 0,
  import_key     TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (visa_id, tenant_id) REFERENCES visas(id, tenant_id) ON DELETE CASCADE,
  FOREIGN KEY (project_id, tenant_id) REFERENCES projects(id, tenant_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_visa_documents_visa    ON visa_documents(tenant_id, visa_id, position);
CREATE INDEX IF NOT EXISTS idx_visa_documents_project ON visa_documents(tenant_id, project_id);
CREATE INDEX IF NOT EXISTS idx_visa_documents_suite   ON visa_documents(tenant_id, project_id, suite_key);
CREATE UNIQUE INDEX IF NOT EXISTS visa_documents_import_key_idx
  ON visa_documents(tenant_id, project_id, import_key) WHERE import_key IS NOT NULL;

-- Gardé par l'existence de la fonction : sur une installation neuve (client Electron), elle est créée par
-- une migration qui vient après celle-ci, et c'est la boucle de migrate_add_sync_infra.sql qui pose alors
-- le déclencheur. Un CREATE TRIGGER nu échouait à la première passe puis collisionnait au réessai.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'touch_updated_at') THEN
    EXECUTE 'DROP TRIGGER IF EXISTS trg_touch_updated_at ON visa_documents';
    EXECUTE 'CREATE TRIGGER trg_touch_updated_at BEFORE UPDATE ON visa_documents '
         || 'FOR EACH ROW EXECUTE FUNCTION touch_updated_at()';
  END IF;
END;
$$;

ALTER TABLE visa_documents ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON visa_documents;
CREATE POLICY tenant_isolation ON visa_documents USING (tenant_id = my_tenant_id());

-- ------------------------------------------------------------
-- 3. visa_a_fournir : documents attendus d'un lot
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS visa_a_fournir (
  id              UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  tenant_id       UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  project_id      TEXT NOT NULL,
  lot_id          TEXT NOT NULL,
  designation     TEXT NOT NULL,
  type            TEXT NOT NULL DEFAULT 'dossier_technique'
                  CHECK (type IN ('dossier_technique', 'plan', 'autre')),
  observations    TEXT,
  -- Renseigné quand la pièce a été remise : la ligne de visa_documents reçue.
  visa_document_id UUID REFERENCES visa_documents(id) ON DELETE SET NULL,
  position        INTEGER NOT NULL DEFAULT 0,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (lot_id, tenant_id) REFERENCES project_lots(id, tenant_id) ON DELETE CASCADE,
  FOREIGN KEY (project_id, tenant_id) REFERENCES projects(id, tenant_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_visa_a_fournir_lot ON visa_a_fournir(tenant_id, project_id, lot_id, position);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'touch_updated_at') THEN
    EXECUTE 'DROP TRIGGER IF EXISTS trg_touch_updated_at ON visa_a_fournir';
    EXECUTE 'CREATE TRIGGER trg_touch_updated_at BEFORE UPDATE ON visa_a_fournir '
         || 'FOR EACH ROW EXECUTE FUNCTION touch_updated_at()';
  END IF;
END;
$$;

ALTER TABLE visa_a_fournir ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON visa_a_fournir;
CREATE POLICY tenant_isolation ON visa_a_fournir USING (tenant_id = my_tenant_id());
