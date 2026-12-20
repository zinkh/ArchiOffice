-- Index BTP de l'INSEE (BT, TP et divers de la construction, base 2010) pour la
-- révision et l'actualisation des prix dans les certificats de paiement.
--
-- Nomenclature publique, GLOBALE et non multi-tenant, comme les tables `ref_*`
-- de la bibliothèque d'ouvrages : une valeur d'index est la même pour tous les
-- cabinets. Lecture par toute personne connectée, écriture par le serveur seul
-- (service role : synchronisation INSEE, saisie de secours par un administrateur
-- de la plateforme). Source : service web SDMX de la BDM, flux
-- INDEX-BT-TP-DIV-IM-2010 (server/indexBtpInsee.ts).

-- Catalogue des séries (une ligne par index : BT01, TP01, ING...).
CREATE TABLE IF NOT EXISTS ref_index_btp_series (
  code TEXT PRIMARY KEY,
  famille TEXT NOT NULL DEFAULT 'divers' CHECK (famille IN ('BT', 'TP', 'divers')),
  libelle TEXT NOT NULL DEFAULT '',
  idbank TEXT,
  arretee BOOLEAN NOT NULL DEFAULT FALSE,
  derniere_periode TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Valeurs mensuelles. `statut` distingue une valeur provisoire (qui peut encore
-- être révisée par l'INSEE) d'une valeur définitive ; `valeur_precedente` et
-- `revise_le` gardent la trace de la dernière révision.
CREATE TABLE IF NOT EXISTS ref_index_btp_valeurs (
  code TEXT NOT NULL REFERENCES ref_index_btp_series(code) ON DELETE CASCADE,
  periode TEXT NOT NULL CHECK (periode ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  valeur NUMERIC(12,4) NOT NULL CHECK (valeur > 0),
  statut TEXT NOT NULL DEFAULT 'definitif' CHECK (statut IN ('provisoire', 'definitif')),
  source TEXT NOT NULL DEFAULT 'insee' CHECK (source IN ('insee', 'manuel')),
  obs_qual TEXT,
  valeur_precedente NUMERIC(12,4),
  revise_le TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (code, periode)
);

CREATE INDEX IF NOT EXISTS ref_index_btp_valeurs_periode ON ref_index_btp_valeurs(periode);

-- Journal des synchronisations (la plus récente renseigne l'écran).
CREATE TABLE IF NOT EXISTS ref_index_btp_sync (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ,
  ok BOOLEAN,
  nb_series INTEGER DEFAULT 0,
  nb_valeurs INTEGER DEFAULT 0,
  nb_nouvelles INTEGER DEFAULT 0,
  nb_revisees INTEGER DEFAULT 0,
  derniere_periode TEXT,
  erreur TEXT
);

CREATE INDEX IF NOT EXISTS ref_index_btp_sync_started ON ref_index_btp_sync(started_at DESC);

ALTER TABLE ref_index_btp_series  ENABLE ROW LEVEL SECURITY;
ALTER TABLE ref_index_btp_valeurs ENABLE ROW LEVEL SECURITY;
ALTER TABLE ref_index_btp_sync    ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['ref_index_btp_series', 'ref_index_btp_valeurs', 'ref_index_btp_sync'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS "read_all_authenticated" ON %I', t);
    EXECUTE format('CREATE POLICY "read_all_authenticated" ON %I FOR SELECT TO authenticated USING (true)', t);
  END LOOP;
END $$;

-- Situations : régularisation des révisions calculées avec des index
-- provisoires, reportée sur une situation ultérieure du même marché.
--   revision_regularisation : [{situation_id, numero, coeff_provisoire, coeff_definitif, periode_ht, montant_ht}]
ALTER TABLE situations
  ADD COLUMN IF NOT EXISTS revision_regularisation_ht NUMERIC(15,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS revision_regularisation JSONB DEFAULT '[]';
