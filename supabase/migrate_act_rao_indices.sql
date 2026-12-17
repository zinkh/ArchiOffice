-- Indices du RAO (ACT, F5). Appliquée via le MCP Supabase.
-- Le RAO de travail reste UN SEUL, modifié en place (consultation, act_data). Un nouvel indice (A, B, C...) n'est créé qu'à la
-- DIFFUSION : le serveur y fige le récapitulatif (src/lib/actRecapitulatif.ts) avec le motif, l'auteur et la date. Un indice
-- diffusé ne se modifie ni ne se supprime directement (ajout seul) ; seule la suppression en cascade d'une affaire passe.
-- Cloisonnée par tenant_id (RLS tenant_isolation, clé étrangère composite). Hors SYNC_TABLES.
CREATE TABLE IF NOT EXISTS act_rao_indices (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  project_id     TEXT NOT NULL,
  indice         TEXT NOT NULL CHECK (indice ~ '^[A-Z]$'),
  motif          TEXT NOT NULL CHECK (char_length(btrim(motif)) >= 10),
  diffuse_le     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  diffuse_par    TEXT NOT NULL CHECK (char_length(btrim(diffuse_par)) > 0),
  diffuse_par_id UUID,
  -- Instantané du récapitulatif au moment de la diffusion (lots, classements, montants, statuts, totaux).
  recapitulatif  JSONB NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (id, tenant_id),
  -- Un indice par affaire : la réservation par insertion évite deux diffusions simultanées du même indice.
  UNIQUE (project_id, tenant_id, indice),
  FOREIGN KEY (project_id, tenant_id) REFERENCES projects(id, tenant_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS act_rao_indices_tenant_idx ON act_rao_indices(tenant_id);

ALTER TABLE act_rao_indices ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON act_rao_indices;
CREATE POLICY tenant_isolation ON act_rao_indices USING (tenant_id = my_tenant_id()) WITH CHECK (tenant_id = my_tenant_id());

CREATE OR REPLACE FUNCTION act_rao_indices_ajout_seul() RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' AND pg_trigger_depth() > 1 THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'Un indice diffusé du RAO ne se modifie ni ne se supprime' USING ERRCODE = 'insufficient_privilege';
END;
$$;
DROP TRIGGER IF EXISTS act_rao_indices_ajout_seul ON act_rao_indices;
CREATE TRIGGER act_rao_indices_ajout_seul BEFORE UPDATE OR DELETE ON act_rao_indices
  FOR EACH ROW EXECUTE FUNCTION act_rao_indices_ajout_seul();
