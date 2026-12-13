-- Historique des indices d'une proposition et de son étude de faisabilité.
--
-- Jusqu'ici l'indice (A, B, C...) n'était qu'un texte : le changer ne gardait rien de l'indice quitté, le contenu
-- était écrasé. Désormais, quand l'indice change, le serveur met de côté une COPIE COMPLÈTE de l'état qui quitte
-- l'indice, avec un résumé de ce qui a changé par rapport à l'indice précédent (server/proposalRevisions.ts).
--
-- Une ligne par (proposition, nature, indice quitté) :
--   kind     = 'proposition' (la proposition commerciale, indice `proposals.ind`)
--            | 'faisabilite' (l'étude de faisabilité, indice `proposals.feasibility_indice`)
--   snapshot = proposition : { proposal: <ligne proposals>, specialties: [...] }
--              faisabilité : { meta: { indice, issueDate }, sections: [<lignes proposal_feasibility_sections>] }
--   summary  = [{ label, before, after }] : les écarts avec l'indice précédent (vide pour le premier indice)
--   reason   = 'changement_indice' | 'restauration' (la copie prise juste avant de rétablir un ancien indice)
--
-- Additive et rejouable : une nouvelle table, jamais une modification de l'existant. Une instance qui ne l'a pas
-- encore jouée continue de fonctionner : le serveur ignore la table absente et le journalise (le changement d'indice
-- reste alors possible, sans copie), voir server/proposalRevisions.ts.
-- Le serveur (clé de service) lit et écrit ; la RLS isole par `tenant_id`.

CREATE TABLE IF NOT EXISTS proposal_revisions (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  proposal_id   TEXT NOT NULL REFERENCES proposals(id) ON DELETE CASCADE,
  kind          TEXT NOT NULL CHECK (kind IN ('proposition', 'faisabilite')),
  indice        TEXT NOT NULL,
  issued_at     DATE,
  snapshot      JSONB NOT NULL,
  summary       JSONB NOT NULL DEFAULT '[]'::jsonb,
  reason        TEXT NOT NULL DEFAULT 'changement_indice' CHECK (reason IN ('changement_indice', 'restauration')),
  note          TEXT,
  created_by    TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_proposal_revisions_lookup
  ON proposal_revisions (tenant_id, proposal_id, kind, created_at DESC);

ALTER TABLE proposal_revisions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON proposal_revisions;
CREATE POLICY tenant_isolation ON proposal_revisions
  FOR ALL USING (tenant_id = my_tenant_id());

-- Double authentification : toute nouvelle table avec RLS reçoit la politique restrictive aal2_required
-- (voir migrate_rls_aal2.sql). Sans effet sur une instance qui n'a pas posé private.aal2_ok().
DO $$
BEGIN
  IF to_regprocedure('private.aal2_ok()') IS NOT NULL THEN
    EXECUTE 'DROP POLICY IF EXISTS aal2_required ON public.proposal_revisions';
    EXECUTE 'CREATE POLICY aal2_required ON public.proposal_revisions AS RESTRICTIVE FOR ALL TO authenticated '
         || 'USING ((SELECT private.aal2_ok())) WITH CHECK ((SELECT private.aal2_ok()))';
  END IF;
END
$$;
