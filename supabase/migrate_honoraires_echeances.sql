-- ============================================================
-- MIGRATION : échéancier des honoraires (prévisionnel de paiement)
-- ============================================================
--
-- Une ligne = un règlement d'honoraires attendu (ou déjà facturé, ou encaissé) pour une affaire,
-- dans un mois donné. Remplace le classeur « Planning des règlements d'honoraires » : le prévisionnel
-- de trésorerie de l'agence est la somme de ces lignes, mois par mois.
--
--   statut : prevu (pas encore facturé) | facture (note émise) | paye (encaissé)
--   date_prevue : premier jour du mois de règlement attendu ou constaté

CREATE TABLE IF NOT EXISTS honoraires_echeances (
  id           UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  tenant_id    UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  project_id   TEXT NOT NULL,
  -- Mission concernée (ESQ, APS, DET...), facultative : le classeur d'origine chiffre par mois, pas par mission.
  mission      TEXT,
  libelle      TEXT,
  montant_ht   NUMERIC(14, 2) NOT NULL,
  date_prevue  DATE NOT NULL,
  statut       TEXT NOT NULL DEFAULT 'prevu' CHECK (statut IN ('prevu', 'facture', 'paye')),
  -- Numéro de la note d'honoraires (« F4 » du classeur, saisi tel quel).
  numero_note  TEXT,
  notes        TEXT,
  -- Empreinte d'une ligne issue de l'import Excel : un second import ne la recrée pas.
  import_key   TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (project_id, tenant_id) REFERENCES projects(id, tenant_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_honoraires_echeances_date    ON honoraires_echeances(tenant_id, date_prevue);
CREATE INDEX IF NOT EXISTS idx_honoraires_echeances_project ON honoraires_echeances(tenant_id, project_id);
-- Index total, pas partiel : PostgREST n'émet pas le prédicat dans son ON CONFLICT (upsert de l'import).
-- Les NULL restent distincts : les échéances saisies à la main n'ont pas d'empreinte.
CREATE UNIQUE INDEX IF NOT EXISTS honoraires_echeances_import_key_idx
  ON honoraires_echeances(tenant_id, project_id, import_key);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'touch_updated_at') THEN
    EXECUTE 'DROP TRIGGER IF EXISTS trg_touch_updated_at ON honoraires_echeances';
    EXECUTE 'CREATE TRIGGER trg_touch_updated_at BEFORE UPDATE ON honoraires_echeances '
         || 'FOR EACH ROW EXECUTE FUNCTION touch_updated_at()';
  END IF;
END;
$$;

ALTER TABLE honoraires_echeances ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON honoraires_echeances;
CREATE POLICY tenant_isolation ON honoraires_echeances USING (tenant_id = my_tenant_id());
