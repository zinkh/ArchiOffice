-- ============================================================
-- MIGRATION : pièces du DOE « non requises » pour une entreprise
-- Dérogation à la règle des pièces attendues (doe_settings.required_pieces) :
-- une pièce exigée par défaut peut être déclarée non requise pour UNE
-- entreprise d'une opération (ex. pas de garantie pour un lot de démolition).
-- Les réglages de l'opération ne changent pas, les autres entreprises non plus.
-- ============================================================
CREATE TABLE IF NOT EXISTS doe_piece_dispenses (
  id             UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  tenant_id      UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  project_id     TEXT REFERENCES projects(id) ON DELETE CASCADE NOT NULL,
  -- Même convention que doe_requests.entreprise_key (contact_id du lot, à défaut le nom).
  entreprise_key TEXT NOT NULL,
  -- Clé de DOE_PIECES (plans_execution, notices, fiches_techniques, ...).
  piece          TEXT NOT NULL,
  motif          TEXT,
  created_by     UUID,
  created_at     TIMESTAMPTZ DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS doe_piece_dispenses_unique
  ON doe_piece_dispenses(tenant_id, project_id, entreprise_key, piece);
CREATE INDEX IF NOT EXISTS idx_doe_piece_dispenses_project
  ON doe_piece_dispenses(tenant_id, project_id);

ALTER TABLE doe_piece_dispenses ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON doe_piece_dispenses;
CREATE POLICY tenant_isolation ON doe_piece_dispenses USING (tenant_id = my_tenant_id());
