-- TVA mensuelle à verser (atelier de facturation, /invoices/tva).
--
-- Jusqu'ici une facture payée ne gardait pas sa date de paiement, et aucun achat
-- n'était enregistré : ni la TVA exigible sur les encaissements, ni la TVA
-- déductible ne pouvaient se calculer.
--
-- 1. invoice_payments  : encaissements d'une facture (partiels admis), datés.
-- 2. tva_achats        : TVA déductible, saisie à la main ou lue dans Zoho Expense.
-- 3. tva_declarations  : mois déclarés, chiffres figés au moment de la déclaration.
-- 4. tva_reglages      : régime (encaissements ou débits), crédit de départ et
--                        connexion Zoho Expense (jeton chiffré par le serveur).
--
-- Additive et rejouable. Tables lues et écrites par le serveur seul (clé de
-- service) : elles portent des données financières et un jeton, aucun rôle
-- client n'y accède.

-- Clé composite visée par la clé étrangère : posée aussi par migrate_zz_tenant_composite_fks.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_index i
    WHERE i.indrelid = 'public.invoices'::regclass AND i.indisunique AND i.indpred IS NULL AND i.indnkeyatts = 2
      AND (SELECT array_agg(a.attname::text ORDER BY a.attname) FROM pg_attribute a WHERE a.attrelid = i.indrelid AND a.attnum = ANY (i.indkey)) = ARRAY['id', 'tenant_id']
  ) THEN
    ALTER TABLE public.invoices ADD CONSTRAINT invoices_id_tenant_id_key UNIQUE (id, tenant_id);
  END IF;
END
$$;

CREATE TABLE IF NOT EXISTS invoice_payments (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  invoice_id        TEXT NOT NULL,
  date_encaissement DATE NOT NULL,
  -- Négatif : remboursement d'un avoir.
  montant_ttc       NUMERIC(14, 2) NOT NULL CHECK (montant_ttc <> 0),
  -- NULL : TVA déduite de la facture. Renseigné quand la facture locale ne la porte pas.
  montant_tva       NUMERIC(14, 2),
  source            TEXT NOT NULL DEFAULT 'manuel' CHECK (source IN ('manuel', 'statut', 'zoho')),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (invoice_id, tenant_id) REFERENCES invoices(id, tenant_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_invoice_payments_invoice ON invoice_payments (tenant_id, invoice_id);
CREATE INDEX IF NOT EXISTS idx_invoice_payments_date    ON invoice_payments (tenant_id, date_encaissement);

CREATE TABLE IF NOT EXISTS tva_achats (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  date_piece     DATE NOT NULL,
  -- Date qui décide du mois de déduction.
  date_deduction DATE NOT NULL,
  fournisseur    TEXT,
  libelle        TEXT,
  categorie      TEXT,
  montant_ht     NUMERIC(14, 2) NOT NULL DEFAULT 0,
  montant_tva    NUMERIC(14, 2) NOT NULL DEFAULT 0,
  -- Part déductible de la TVA (0 pour un hôtel, 80 pour le carburant d'une voiture).
  taux_deduction NUMERIC(5, 2) NOT NULL DEFAULT 100 CHECK (taux_deduction BETWEEN 0 AND 100),
  immobilisation BOOLEAN NOT NULL DEFAULT FALSE,
  source         TEXT NOT NULL DEFAULT 'manuel' CHECK (source IN ('manuel', 'zoho_expense')),
  external_id    TEXT,
  -- Ligne importée puis corrigée ici : la synchronisation ne la touche plus.
  modifie        BOOLEAN NOT NULL DEFAULT FALSE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_tva_achats_date ON tva_achats (tenant_id, date_deduction);
-- Index total (les NULL restent distincts) : PostgREST n'émet pas de prédicat dans son ON CONFLICT.
CREATE UNIQUE INDEX IF NOT EXISTS tva_achats_external_idx ON tva_achats (tenant_id, source, external_id);

CREATE TABLE IF NOT EXISTS tva_declarations (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  mois          TEXT NOT NULL CHECK (mois ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  chiffres      JSONB NOT NULL,
  declared_by   TEXT,
  declared_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, mois)
);

CREATE TABLE IF NOT EXISTS tva_reglages (
  tenant_id                  UUID PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  regime                     TEXT NOT NULL DEFAULT 'encaissements' CHECK (regime IN ('encaissements', 'debits')),
  -- Premier mois calculé (AAAA-MM) et crédit de TVA reporté sur ce mois.
  mois_debut                 TEXT CHECK (mois_debut IS NULL OR mois_debut ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  credit_initial             NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (credit_initial >= 0),
  zoho_expense_org_id        TEXT,
  zoho_expense_refresh_token TEXT,
  zoho_expense_synced_at     TIMESTAMPTZ,
  updated_at                 TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE invoice_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE tva_achats       ENABLE ROW LEVEL SECURITY;
ALTER TABLE tva_declarations ENABLE ROW LEVEL SECURITY;
ALTER TABLE tva_reglages     ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE invoice_payments, tva_achats, tva_declarations, tva_reglages FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE invoice_payments, tva_achats, tva_declarations, tva_reglages FROM authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE invoice_payments, tva_achats, tva_declarations, tva_reglages TO service_role;
  END IF;
END
$$;
