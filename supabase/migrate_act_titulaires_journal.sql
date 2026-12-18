-- ============================================================
-- ACT : listing des titulaires d'un accord-cadre et journal des décisions
-- ============================================================
-- Étape 1 de l'enrichissement du module ACT pour les marchés subséquents d'accord-cadre.
--
-- 1. `accord_cadre_listings` et `accord_cadre_listing_titulaires` : le listing des attributaires d'un accord-cadre
--    (entreprise, SIRET, lot, secteur géographique), importé depuis un tableur. Il sert à contrôler qu'une
--    entreprise qui remet une offre est bien titulaire du lot et du secteur (src/lib/accordCadreTitulaires.ts).
--    Distinct de `marches_entreprises` : celui-ci est UNE ligne par titulaire ET par affaire (montants, signature),
--    sans lot ni secteur multiples. Le rapprochement avec les fiches contact se fait par SIRET à la lecture, sans clé stockée
--    (une colonne contact_id aurait dû être listée dans merge_contacts : retirée par la migration act_listing_titulaires_retire_contact_id).
-- 2. `act_journal` : journal des décisions de l'architecte qui engagent le RAO (levée d'un signalement
--    d'irrégularité, décision sur une pièce hors délai). EN AJOUT SEUL : ni modification ni suppression directe,
--    seule la suppression en cascade d'une affaire ou d'un cabinet l'efface.
--
-- Toutes les tables sont cloisonnées par `tenant_id` (RLS `tenant_isolation`, clés étrangères composites).
-- Hors `SYNC_TABLES` : rien à propager vers un poste local. Ajouts seulement.

-- ── Listings ────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS accord_cadre_listings (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  nom             TEXT NOT NULL CHECK (char_length(btrim(nom)) > 0),
  maitre_ouvrage  TEXT,
  reference       TEXT,
  source_fichier  TEXT,
  created_by      UUID,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (id, tenant_id)
);
CREATE INDEX IF NOT EXISTS accord_cadre_listings_tenant ON accord_cadre_listings(tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS accord_cadre_listing_titulaires (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  listing_id      UUID NOT NULL,
  entreprise_nom  TEXT NOT NULL CHECK (char_length(btrim(entreprise_nom)) > 0),
  -- Nom comparable (minuscules, sans accents ni forme juridique) : voir normaliserNom, src/lib/accordCadreTitulaires.ts.
  nom_normalise   TEXT NOT NULL,
  siret           TEXT CHECK (siret IS NULL OR siret ~ '^[0-9]{14}$'),
  -- Lot normalisé (« 5 » pour « Lot 05 ») et secteur normalisé (« LN10 ») ; secteur vide = tous les secteurs.
  lot             TEXT NOT NULL CHECK (char_length(btrim(lot)) > 0),
  secteur         TEXT NOT NULL DEFAULT '',
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (listing_id, tenant_id) REFERENCES accord_cadre_listings(id, tenant_id) ON DELETE CASCADE
);
-- Aucun doublon dans un listing : même entreprise (SIRET, à défaut nom), même lot, même secteur.
CREATE UNIQUE INDEX IF NOT EXISTS accord_cadre_listing_titulaires_uniq
  ON accord_cadre_listing_titulaires(listing_id, (COALESCE(siret, nom_normalise)), lot, secteur);
-- Index de la clé étrangère composite (listing_id, tenant_id), dans l'ordre de la clé.
DROP INDEX IF EXISTS accord_cadre_listing_titulaires_tenant;
CREATE INDEX IF NOT EXISTS accord_cadre_listing_titulaires_fk ON accord_cadre_listing_titulaires(listing_id, tenant_id);
CREATE INDEX IF NOT EXISTS accord_cadre_listing_titulaires_siret ON accord_cadre_listing_titulaires(listing_id, siret) WHERE siret IS NOT NULL;
CREATE INDEX IF NOT EXISTS accord_cadre_listing_titulaires_nom ON accord_cadre_listing_titulaires(listing_id, nom_normalise);

ALTER TABLE accord_cadre_listings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON accord_cadre_listings;
CREATE POLICY tenant_isolation ON accord_cadre_listings USING (tenant_id = my_tenant_id());

ALTER TABLE accord_cadre_listing_titulaires ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON accord_cadre_listing_titulaires;
CREATE POLICY tenant_isolation ON accord_cadre_listing_titulaires USING (tenant_id = my_tenant_id());

-- ── Journal des décisions (ajout seul) ──────────────────────
CREATE TABLE IF NOT EXISTS act_journal (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  project_id   TEXT NOT NULL,
  type         TEXT NOT NULL CHECK (type IN ('irregularite_levee', 'piece_tardive_acceptee', 'piece_tardive_refusee')),
  -- Identifiants DANS la consultation (jsonb) : consultation.offres[].lot_id / entreprise_id / id.
  lot_id       TEXT,
  entreprise_id TEXT,
  offre_id     TEXT,
  -- Code du signalement levé (non_titulaire, hors_secteur, tardive...) ou identifiant de la pièce.
  objet        TEXT,
  -- Motif écrit obligatoire : au moins 10 caractères utiles (MOTIF_MIN, src/lib/actRegularite.ts).
  motif        TEXT NOT NULL CHECK (char_length(btrim(motif)) >= 10),
  auteur_id    UUID,
  auteur_nom   TEXT NOT NULL CHECK (char_length(btrim(auteur_nom)) > 0),
  avant        JSONB,
  apres        JSONB,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (project_id, tenant_id) REFERENCES projects(id, tenant_id) ON DELETE CASCADE
);
-- Index de la clé étrangère composite (project_id, tenant_id), dans l'ordre de la clé, puis du plus récent au plus ancien.
DROP INDEX IF EXISTS act_journal_project;
CREATE INDEX IF NOT EXISTS act_journal_project_fk ON act_journal(project_id, tenant_id, created_at DESC);

ALTER TABLE act_journal ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_read ON act_journal;
DROP POLICY IF EXISTS tenant_append ON act_journal;
-- Lecture et ajout seulement : aucune politique de modification ni de suppression pour les rôles de l'API.
CREATE POLICY tenant_read ON act_journal FOR SELECT USING (tenant_id = my_tenant_id());
CREATE POLICY tenant_append ON act_journal FOR INSERT WITH CHECK (tenant_id = my_tenant_id());

-- Même le rôle serveur (service_role, qui contourne la RLS) ne modifie ni ne supprime une entrée. Seule la
-- suppression EN CASCADE d'une affaire ou d'un cabinet (profondeur de déclencheur > 1) passe.
CREATE OR REPLACE FUNCTION act_journal_ajout_seul() RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' AND pg_trigger_depth() > 1 THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'act_journal est en ajout seul : % refusé', TG_OP USING ERRCODE = 'insufficient_privilege';
END;
$$;

DROP TRIGGER IF EXISTS act_journal_ajout_seul ON act_journal;
CREATE TRIGGER act_journal_ajout_seul
  BEFORE UPDATE OR DELETE ON act_journal
  FOR EACH ROW EXECUTE FUNCTION act_journal_ajout_seul();

-- Index des clés étrangères tenant_id (get_advisors performance : unindexed_foreign_keys)
CREATE INDEX IF NOT EXISTS accord_cadre_listing_titulaires_tenant_idx ON public.accord_cadre_listing_titulaires (tenant_id);
CREATE INDEX IF NOT EXISTS act_journal_tenant_idx ON public.act_journal (tenant_id);
