-- ============================================================
-- MIGRATION : pièces administratives des entreprises, sous-traitants et
-- cotraitants (obligation de vigilance, assurances, attestations)
-- ============================================================
--
-- Les pièces appartiennent à la SOCIÉTÉ (fiche contact), pas à une affaire :
-- une attestation URSSAF reçue une fois vaut pour toutes les opérations.
--   - tiers_reglages  : réglages des relances du cabinet ;
--   - tiers_suivis    : une fiche suivie, son rôle, son lien de dépôt (seul le
--                       HACHÉ du jeton est stocké) et le suivi des relances ;
--   - tiers_documents : les pièces reçues, leurs dates et leur avis.
--
-- Tables réservées au serveur (clé de service) : la liste des salariés
-- étrangers et les attestations sont des données sensibles. RLS activée SANS
-- politique, et aucun droit pour anon ni authenticated.

CREATE TABLE IF NOT EXISTS tiers_reglages (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id              UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  reminder_enabled       BOOLEAN NOT NULL DEFAULT true,
  reminder_interval_days INTEGER NOT NULL DEFAULT 7,
  reminder_max           INTEGER NOT NULL DEFAULT 4,
  -- Nombre de jours avant échéance à partir duquel une pièce est à renouveler.
  preavis_jours          INTEGER NOT NULL DEFAULT 30,
  instructions           TEXT,
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS tiers_reglages_tenant_idx ON tiers_reglages(tenant_id);

CREATE TABLE IF NOT EXISTS tiers_suivis (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  contact_id       TEXT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  role             TEXT NOT NULL DEFAULT 'entreprise'
                   CHECK (role IN ('entreprise', 'sous_traitant', 'cotraitant')),
  email            TEXT,
  -- Personne du cabinet alertée.
  responsible_id   UUID,
  -- Pièces exigées de cette fiche ; NULL = celles de son rôle.
  required_types   JSONB,
  token_hash       TEXT,
  expires_at       TIMESTAMPTZ,
  sent_at          TIMESTAMPTZ,
  last_reminder_at TIMESTAMPTZ,
  reminder_count   INTEGER NOT NULL DEFAULT 0,
  last_opened_at   TIMESTAMPTZ,
  -- Situation déjà signalée au responsable : une alerte ne part que si elle change.
  alert_signature  TEXT,
  created_by       UUID,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- Pas d'index unique (tenant_id, contact_id) : la fusion de contacts doit pouvoir
-- rattacher les lignes avant de dédoublonner ; le serveur refuse le doublon.
CREATE INDEX IF NOT EXISTS tiers_suivis_contact_idx ON tiers_suivis(tenant_id, contact_id);
CREATE UNIQUE INDEX IF NOT EXISTS tiers_suivis_token_idx ON tiers_suivis(token_hash) WHERE token_hash IS NOT NULL;

CREATE TABLE IF NOT EXISTS tiers_documents (
  id              TEXT PRIMARY KEY,
  tenant_id       UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  contact_id      TEXT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  doc_type        TEXT NOT NULL,
  name            TEXT NOT NULL,
  file_url        TEXT NOT NULL,
  storage_backend TEXT,
  mime_type       TEXT,
  size_bytes      BIGINT,
  sha256          TEXT,
  date_emission   DATE,
  date_expiration DATE,
  statut          TEXT NOT NULL DEFAULT 'a_verifier'
                  CHECK (statut IN ('a_verifier', 'valide', 'refuse')),
  commentaire     TEXT,
  source          TEXT NOT NULL DEFAULT 'cabinet' CHECK (source IN ('tiers', 'cabinet')),
  deposited_by    TEXT,
  uploaded_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  validated_at    TIMESTAMPTZ,
  validated_by    TEXT
);
CREATE INDEX IF NOT EXISTS tiers_documents_contact_idx ON tiers_documents(tenant_id, contact_id, doc_type);

ALTER TABLE tiers_reglages  ENABLE ROW LEVEL SECURITY;
ALTER TABLE tiers_suivis    ENABLE ROW LEVEL SECURITY;
ALTER TABLE tiers_documents ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE tiers_reglages, tiers_suivis, tiers_documents FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE tiers_reglages, tiers_suivis, tiers_documents FROM authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE tiers_reglages, tiers_suivis, tiers_documents TO service_role;
  END IF;
  -- Clé composite (même cabinet que le contact) quand contacts la porte déjà ;
  -- sur une base neuve, migrate_zz_tenant_composite_fks.sql s'en charge ensuite.
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'contacts'::regclass AND contype = 'u'
      AND pg_get_constraintdef(oid) = 'UNIQUE (id, tenant_id)'
  ) THEN
    ALTER TABLE tiers_suivis DROP CONSTRAINT IF EXISTS tiers_suivis_contact_id_fkey;
    ALTER TABLE tiers_suivis DROP CONSTRAINT IF EXISTS tiers_suivis_contact_tenant_fkey;
    ALTER TABLE tiers_suivis ADD CONSTRAINT tiers_suivis_contact_tenant_fkey
      FOREIGN KEY (contact_id, tenant_id) REFERENCES contacts(id, tenant_id) ON DELETE CASCADE;
    ALTER TABLE tiers_documents DROP CONSTRAINT IF EXISTS tiers_documents_contact_id_fkey;
    ALTER TABLE tiers_documents DROP CONSTRAINT IF EXISTS tiers_documents_contact_tenant_fkey;
    ALTER TABLE tiers_documents ADD CONSTRAINT tiers_documents_contact_tenant_fkey
      FOREIGN KEY (contact_id, tenant_id) REFERENCES contacts(id, tenant_id) ON DELETE CASCADE;
  END IF;
END
$$;
