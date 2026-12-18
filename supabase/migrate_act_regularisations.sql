-- Régularisations d'offres irrégulières (ACT, F3). Appliquée via le MCP Supabase.
-- Une ligne = une demande faite à une entreprise de régulariser (ou de modifier) son offre : motif, délai, réponse,
-- décision motivée. Le TYPE (regularisation | modification) est posé par le serveur d'après le classement des changements
-- (src/lib/actRegularisation.ts). Les décisions (acceptée, refusée) sont définitives : un trigger refuse de rouvrir
-- une demande terminée. Cloisonnée par tenant_id (RLS tenant_isolation, clé étrangère composite). Hors SYNC_TABLES.
CREATE TABLE IF NOT EXISTS act_regularisations (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  project_id      TEXT NOT NULL,
  -- Identifiants DANS la consultation (jsonb) : consultation.offres[].lot_id / entreprise_id / id.
  lot_id          TEXT,
  entreprise_id   TEXT,
  offre_id        TEXT,
  type            TEXT NOT NULL CHECK (type IN ('regularisation', 'modification')),
  signalement_code TEXT NOT NULL,
  objet           TEXT,
  motif           TEXT NOT NULL CHECK (char_length(btrim(motif)) >= 10),
  statut          TEXT NOT NULL DEFAULT 'demandee' CHECK (statut IN ('demandee', 'recue', 'acceptee', 'refusee')),
  demandee_le     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  demande_par     TEXT NOT NULL CHECK (char_length(btrim(demande_par)) > 0),
  demande_par_id  UUID,
  delai_le        TIMESTAMPTZ,
  reponse_le      TIMESTAMPTZ,
  decision_motif  TEXT,
  decide_par      TEXT,
  decide_par_id   UUID,
  decide_le       TIMESTAMPTZ,
  -- Éléments remis avant et après (classement, voir classerChangement) : postes ajoutés, prix modifiés, pièces.
  avant           JSONB,
  apres           JSONB,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (id, tenant_id),
  FOREIGN KEY (project_id, tenant_id) REFERENCES projects(id, tenant_id) ON DELETE CASCADE,
  -- Une décision porte son motif, son auteur et sa date.
  CHECK (statut NOT IN ('acceptee', 'refusee') OR (char_length(btrim(coalesce(decision_motif, ''))) >= 10 AND decide_par IS NOT NULL AND decide_le IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS act_regularisations_project_fk ON act_regularisations(project_id, tenant_id, demandee_le DESC);
CREATE INDEX IF NOT EXISTS act_regularisations_tenant_idx ON act_regularisations(tenant_id);

ALTER TABLE act_regularisations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON act_regularisations;
CREATE POLICY tenant_isolation ON act_regularisations USING (tenant_id = my_tenant_id()) WITH CHECK (tenant_id = my_tenant_id());

-- Une demande acceptée ou refusée ne se rouvre ni ne se modifie ; elle ne se supprime pas directement (cascade d'une affaire seulement).
CREATE OR REPLACE FUNCTION act_regularisations_decision_definitive() RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF pg_trigger_depth() > 1 OR OLD.statut IN ('demandee', 'recue') THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'Une régularisation décidée ne se supprime pas' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.statut IN ('acceptee', 'refusee') THEN
    RAISE EXCEPTION 'Une régularisation décidée ne se modifie pas' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS act_regularisations_decision_definitive ON act_regularisations;
CREATE TRIGGER act_regularisations_decision_definitive BEFORE UPDATE OR DELETE ON act_regularisations
  FOR EACH ROW EXECUTE FUNCTION act_regularisations_decision_definitive();
