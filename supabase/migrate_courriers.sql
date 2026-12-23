-- ============================================================
-- MIGRATION : registre du courrier postal entrant et sortant
-- ============================================================
--
-- Une ligne par courrier : lettre reçue ou envoyée, recommandé avec accusé de
-- réception (AR), remise en main propre. Le numéro (E-2026-001, S-2026-001) est
-- attribué par le serveur, jamais saisi. Les scans (lettre, preuve de dépôt,
-- avis de réception) sont des lignes de `documents` (resource_type = 'courriers').
-- Voir server/routes/courriers.ts et src/pages/Courriers.tsx.
--
-- Hors SYNC_TABLES, comme phone_calls. À ne pas confondre avec la messagerie
-- (e-mails) ni avec mail_drafts.

CREATE TABLE IF NOT EXISTS courriers (
  id TEXT PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  sens TEXT NOT NULL
    CONSTRAINT courriers_sens_check CHECK (sens IN ('entrant', 'sortant')),
  -- Numéro d'ordre par cabinet, sens et année : figé à la création.
  annee INTEGER NOT NULL,
  numero INTEGER NOT NULL CONSTRAINT courriers_numero_check CHECK (numero > 0),
  -- Entrant : date de réception au cabinet. Sortant : date de la lettre.
  date_courrier DATE NOT NULL,
  objet TEXT NOT NULL,
  notes TEXT,
  correspondant_nom TEXT,
  correspondant_societe TEXT,
  contact_id TEXT REFERENCES contacts(id) ON DELETE SET NULL,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  -- TEXT sans FK, comme tasks.assignee_id.
  responsable_id TEXT,
  statut TEXT NOT NULL DEFAULT 'a_traiter'
    CONSTRAINT courriers_statut_check CHECK (statut IN ('a_traiter', 'en_cours', 'traite')),
  reponse_avant DATE,
  mode_envoi TEXT NOT NULL DEFAULT 'simple'
    CONSTRAINT courriers_mode_check CHECK (mode_envoi IN ('simple', 'suivi', 'recommande_ar', 'main_propre', 'autre')),
  numero_suivi TEXT,
  affranchissement NUMERIC(10, 2)
    CONSTRAINT courriers_affranchissement_check CHECK (affranchissement IS NULL OR affranchissement >= 0),
  date_depot DATE,
  date_presentation DATE,
  issue TEXT
    CONSTRAINT courriers_issue_check CHECK (issue IS NULL OR issue IN ('distribue', 'refuse', 'non_reclame')),
  date_issue DATE,
  -- Retour de l'avis de réception, ou signature de la décharge (main propre).
  date_ar DATE,
  -- Rappel « AR non revenu » déjà envoyé : pris par une mise à jour conditionnelle.
  rappel_ar_at TIMESTAMPTZ,
  task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Réserve le numéro par l'insertion (nouvel essai sur 23505 côté serveur).
CREATE UNIQUE INDEX IF NOT EXISTS courriers_numero_idx ON courriers(tenant_id, sens, annee, numero);
CREATE INDEX IF NOT EXISTS idx_courriers_tenant_date    ON courriers(tenant_id, date_courrier DESC);
CREATE INDEX IF NOT EXISTS idx_courriers_tenant_project ON courriers(tenant_id, project_id);
CREATE INDEX IF NOT EXISTS idx_courriers_contact        ON courriers(contact_id);
CREATE INDEX IF NOT EXISTS idx_courriers_ar_attendu     ON courriers(date_depot)
  WHERE mode_envoi = 'recommande_ar' AND date_ar IS NULL AND rappel_ar_at IS NULL;

ALTER TABLE courriers ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "tenant_isolation" ON courriers;
CREATE POLICY "tenant_isolation" ON courriers
  USING (tenant_id = my_tenant_id());

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.courriers TO service_role';
  END IF;
END $$;
