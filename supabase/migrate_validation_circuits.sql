-- ============================================================
-- MIGRATION : circuits de validation personnalisables
-- ============================================================
--
-- Le cabinet dessine ses circuits (éditeur React Flow) : début, étapes (qui valide, règle
-- « un » ou « tous », délai), fins approuvée ou rejetée, branches parallèles et retours sur
-- rejet. Un circuit se lance sur un objet métier : les fiches VISA d'abord (`domaine = 'visa'`),
-- les factures et situations ensuite, avec le même moteur (`src/lib/validationCircuit.ts`).
--
--   - validation_circuits  : les modèles de circuit du cabinet (graphe jsonb) ;
--   - validation_instances : un circuit lancé sur un objet, avec le graphe FIGÉ au lancement
--                            et les valideurs résolus à ce moment ;
--   - validation_actions   : les décisions (journal, jamais réécrit).
--
-- L'état d'une instance se recalcule en rejouant les décisions sur le graphe figé ; `statut`
-- et `etapes_actives` n'en sont qu'une copie pour lister « mes validations ».

-- ------------------------------------------------------------
-- 1. validation_circuits
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS validation_circuits (
  id           UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  tenant_id    UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  domaine      TEXT NOT NULL DEFAULT 'visa' CHECK (domaine IN ('visa', 'facture', 'situation')),
  nom          TEXT NOT NULL,
  description  TEXT,
  graphe       JSONB NOT NULL DEFAULT '{"nodes": [], "edges": []}'::jsonb,
  par_defaut   BOOLEAN NOT NULL DEFAULT FALSE,
  actif        BOOLEAN NOT NULL DEFAULT TRUE,
  -- Concurrence optimiste : l'écran renvoie la révision lue (409 DOC_STALE sinon).
  revision     INTEGER NOT NULL DEFAULT 1,
  created_by   UUID,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT validation_circuits_id_tenant_id_key UNIQUE (id, tenant_id)
);
CREATE INDEX IF NOT EXISTS idx_validation_circuits_tenant ON validation_circuits(tenant_id, domaine);
-- Un seul circuit par défaut par cabinet et par domaine.
CREATE UNIQUE INDEX IF NOT EXISTS validation_circuits_defaut_idx
  ON validation_circuits(tenant_id, domaine) WHERE par_defaut;

-- ------------------------------------------------------------
-- 2. validation_instances
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS validation_instances (
  id               UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  tenant_id        UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  -- Le modèle d'origine ; le graphe utilisé est la copie ci-dessous (un modèle modifié ou
  -- supprimé ne change pas un circuit déjà lancé).
  circuit_id       UUID,
  circuit_nom      TEXT NOT NULL,
  domaine          TEXT NOT NULL CHECK (domaine IN ('visa', 'facture', 'situation')),
  -- Identifiant de l'objet validé (visas.id pour le domaine 'visa').
  objet_id         TEXT NOT NULL,
  project_id       TEXT,
  graphe           JSONB NOT NULL,
  -- { "<node_id>": ["<user_id>", ...] } : valideurs résolus au lancement.
  valideurs        JSONB NOT NULL DEFAULT '{}'::jsonb,
  statut           TEXT NOT NULL DEFAULT 'en_cours' CHECK (statut IN ('en_cours', 'approuve', 'rejete', 'annule')),
  etapes_actives   TEXT[] NOT NULL DEFAULT '{}',
  -- Personnes attendues sur les étapes actives (liste « à traiter »).
  attendus         UUID[] NOT NULL DEFAULT '{}',
  -- { "<node_id>": "<horodatage de la dernière relance>" }
  relances         JSONB NOT NULL DEFAULT '{}'::jsonb,
  lance_par        UUID,
  lance_le         TIMESTAMPTZ NOT NULL DEFAULT now(),
  termine_le       TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT validation_instances_id_tenant_id_key UNIQUE (id, tenant_id),
  FOREIGN KEY (circuit_id, tenant_id) REFERENCES validation_circuits(id, tenant_id) ON DELETE SET NULL (circuit_id),
  FOREIGN KEY (project_id, tenant_id) REFERENCES projects(id, tenant_id) ON DELETE CASCADE
);
-- Un seul circuit en cours par objet.
CREATE UNIQUE INDEX IF NOT EXISTS validation_instances_en_cours_idx
  ON validation_instances(tenant_id, domaine, objet_id) WHERE statut = 'en_cours';
CREATE INDEX IF NOT EXISTS idx_validation_instances_objet ON validation_instances(tenant_id, domaine, objet_id);
CREATE INDEX IF NOT EXISTS idx_validation_instances_attendus ON validation_instances USING GIN (attendus) WHERE statut = 'en_cours';

-- ------------------------------------------------------------
-- 3. validation_actions
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS validation_actions (
  id           UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  tenant_id    UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  instance_id  UUID NOT NULL,
  node_id      TEXT NOT NULL,
  user_id      UUID NOT NULL,
  user_nom     TEXT,
  decision     TEXT NOT NULL CHECK (decision IN ('approuve', 'rejete')),
  commentaire  TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (instance_id, tenant_id) REFERENCES validation_instances(id, tenant_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_validation_actions_instance ON validation_actions(tenant_id, instance_id, created_at);

-- ------------------------------------------------------------
-- 4. updated_at et RLS
-- ------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'touch_updated_at') THEN
    EXECUTE 'DROP TRIGGER IF EXISTS trg_touch_updated_at ON validation_circuits';
    EXECUTE 'CREATE TRIGGER trg_touch_updated_at BEFORE UPDATE ON validation_circuits '
         || 'FOR EACH ROW EXECUTE FUNCTION touch_updated_at()';
    EXECUTE 'DROP TRIGGER IF EXISTS trg_touch_updated_at ON validation_instances';
    EXECUTE 'CREATE TRIGGER trg_touch_updated_at BEFORE UPDATE ON validation_instances '
         || 'FOR EACH ROW EXECUTE FUNCTION touch_updated_at()';
  END IF;
END;
$$;

ALTER TABLE validation_circuits  ENABLE ROW LEVEL SECURITY;
ALTER TABLE validation_instances ENABLE ROW LEVEL SECURITY;
ALTER TABLE validation_actions   ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON validation_circuits;
CREATE POLICY tenant_isolation ON validation_circuits  USING (tenant_id = my_tenant_id());
DROP POLICY IF EXISTS tenant_isolation ON validation_instances;
CREATE POLICY tenant_isolation ON validation_instances USING (tenant_id = my_tenant_id());
DROP POLICY IF EXISTS tenant_isolation ON validation_actions;
CREATE POLICY tenant_isolation ON validation_actions   USING (tenant_id = my_tenant_id());
