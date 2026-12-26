-- Instantanés automatiques AVANT le remplacement d'un bloc entier (suite de l'incident SELIA, 11/12/2026).
--
-- Les routes qui remplacent un bloc en bloc (consultation ACT, DPGF, BPU/DQE, planning de chantier) prennent une copie
-- de la ligne existante avant d'écrire quand le remplacement réduit fortement le bloc (moins d'un cinquième du contenu)
-- ou quand la personne confirme l'avoir vidé (`?confirmEmpty=1`). Les écrans la prennent aussi pour la version qui perd
-- un conflit d'enregistrement. Voir server/blockSnapshots.ts.
--
-- Additive et rejouable : une nouvelle table, jamais une modification de l'existant. Une instance qui ne l'a pas encore
-- jouée continue de fonctionner (le module ignore la table absente et le journalise).
-- `block` : 'act_data' | 'bpu_data' | 'dpgfs' | 'project_chantier_planning' | 'study_boards'.
-- `content` : la ligne entière lue avant l'écriture (colonnes de contenu seulement, jamais d'identifiants de cabinet).

CREATE TABLE IF NOT EXISTS block_snapshots (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  project_id  TEXT NOT NULL,
  block       TEXT NOT NULL,
  reason      TEXT NOT NULL,
  content     JSONB NOT NULL,
  items       INTEGER NOT NULL DEFAULT 0,
  created_by  TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_block_snapshots_lookup
  ON block_snapshots (tenant_id, project_id, block, created_at DESC);

ALTER TABLE block_snapshots ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON block_snapshots;
CREATE POLICY tenant_isolation ON block_snapshots
  FOR ALL USING (tenant_id = my_tenant_id());
