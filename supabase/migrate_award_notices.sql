-- Veille concurrentielle : avis de résultats et d'attribution (BOAMP, TED).
--
-- Réservé au plan Enterprise (contrôle côté serveur, server/routes/awardNotices.ts).
-- Les trois tables d'avis n'ont AUCUNE politique de lecture : seul le serveur
-- (clé de service) les lit, après avoir vérifié le plan. Un client Supabase
-- direct ne voit donc rien, ce qui empêche de contourner la réservation.
--
-- Deux sortes d'avis dans award_notices :
--   - tenant_id NULL   : avis PUBLIC, lu par le serveur depuis l'API officielle ;
--   - tenant_id rempli : avis PRIVÉ, importé par un cabinet depuis un fichier.
-- Un cabinet ne peut pas écrire dans les avis publics : un faux avis déposé par
-- l'un ne fausse pas les statistiques des autres.
--
-- Les montants ne figurent pas dans ces avis : amount_ht reste vide jusqu'au
-- rapprochement avec les DECP (phase suivante).

CREATE TABLE IF NOT EXISTS award_notices (
  id                 TEXT PRIMARY KEY,
  tenant_id          UUID REFERENCES tenants(id) ON DELETE CASCADE,
  idweb              TEXT NOT NULL,
  source             TEXT NOT NULL DEFAULT 'pdf' CHECK (source IN ('boamp', 'ted', 'pdf')),
  notice_type        TEXT,
  notice_date        DATE,
  procedure_id       TEXT,
  internal_id        TEXT,
  procedure_type     TEXT,
  title              TEXT,
  cpv                TEXT,
  nuts               TEXT,
  department         TEXT,
  place_city         TEXT,
  place_postal_code  TEXT,
  buyer_name         TEXT,
  buyer_normalized   TEXT,
  buyer_legal_form   TEXT,
  buyer_activity     TEXT,
  buyer_city         TEXT,
  buyer_postal_code  TEXT,
  buyer_department   TEXT,
  buyer_registration TEXT,
  offers_received    INTEGER,
  sme_offers         INTEGER,
  criteria           JSONB NOT NULL DEFAULT '[]'::jsonb,
  group_text         TEXT,
  amount_ht          NUMERIC,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Un seul avis public par numéro, un seul avis privé par cabinet et par numéro.
CREATE UNIQUE INDEX IF NOT EXISTS award_notices_public_idweb_idx
  ON award_notices (idweb) WHERE tenant_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS award_notices_tenant_idweb_idx
  ON award_notices (tenant_id, idweb) WHERE tenant_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_award_notices_date ON award_notices (notice_date DESC);
CREATE INDEX IF NOT EXISTS idx_award_notices_buyer ON award_notices (buyer_normalized);
CREATE INDEX IF NOT EXISTS idx_award_notices_department ON award_notices (department);
CREATE INDEX IF NOT EXISTS idx_award_notices_cpv ON award_notices (cpv);

-- Un lauréat par ligne (et par lot).
CREATE TABLE IF NOT EXISTS award_winners (
  id               TEXT PRIMARY KEY,
  notice_id        TEXT NOT NULL REFERENCES award_notices(id) ON DELETE CASCADE,
  lot              TEXT,
  name             TEXT NOT NULL,
  name_normalized  TEXT NOT NULL,
  offer_id         TEXT,
  chosen_date      DATE,
  size             TEXT,
  registration     TEXT,
  address          TEXT,
  city             TEXT,
  postal_code      TEXT,
  department       TEXT,
  nuts             TEXT,
  email            TEXT,
  phone            TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_award_winners_notice ON award_winners (notice_id);
CREATE INDEX IF NOT EXISTS idx_award_winners_name ON award_winners (name_normalized);
CREATE INDEX IF NOT EXISTS idx_award_winners_department ON award_winners (department);

-- Membres du groupement lauréat, lus dans le texte libre de l'avis. Le rôle est
-- une estimation d'après le nom (server/awardNoticeParser.ts, classifyGroupMember).
CREATE TABLE IF NOT EXISTS award_group_members (
  id               TEXT PRIMARY KEY,
  notice_id        TEXT NOT NULL REFERENCES award_notices(id) ON DELETE CASCADE,
  name             TEXT NOT NULL,
  name_normalized  TEXT NOT NULL,
  role             TEXT NOT NULL DEFAULT 'autre'
                   CHECK (role IN ('architecte', 'bet', 'structure', 'fluides', 'acoustique', 'economie', 'paysage', 'autre')),
  is_mandataire    BOOLEAN NOT NULL DEFAULT FALSE,
  sort_order       INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_award_group_members_notice ON award_group_members (notice_id);
CREATE INDEX IF NOT EXISTS idx_award_group_members_name ON award_group_members (name_normalized, role);

ALTER TABLE award_notices       ENABLE ROW LEVEL SECURITY;
ALTER TABLE award_winners       ENABLE ROW LEVEL SECURITY;
ALTER TABLE award_group_members ENABLE ROW LEVEL SECURITY;
-- Aucune politique : accès réservé à la clé de service (serveur).

-- Suivi par cabinet : l'avis a-t-il été rapproché d'un de ses appels d'offres ?
CREATE TABLE IF NOT EXISTS tenant_award_notices (
  id          TEXT PRIMARY KEY,
  tenant_id   UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  notice_id   TEXT NOT NULL REFERENCES award_notices(id) ON DELETE CASCADE,
  tender_id   TEXT REFERENCES tenders(id) ON DELETE SET NULL,
  status      TEXT NOT NULL DEFAULT 'nouveau' CHECK (status IN ('nouveau', 'rapproche', 'ignore')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, notice_id)
);
CREATE INDEX IF NOT EXISTS idx_tenant_award_notices_tender ON tenant_award_notices (tenant_id, tender_id);

ALTER TABLE tenant_award_notices ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "tenant_isolation" ON tenant_award_notices;
CREATE POLICY "tenant_isolation" ON tenant_award_notices
  USING (tenant_id = my_tenant_id());

-- Analyse concurrentielle d'un appel d'offres : d'où vient le concurrent
-- (avis publié ou saisie à la main) et ce qu'il est devenu.
ALTER TABLE tender_competitors
  ADD COLUMN IF NOT EXISTS award_notice_id TEXT REFERENCES award_notices(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS outcome         TEXT,
  ADD COLUMN IF NOT EXISTS siret           TEXT,
  ADD COLUMN IF NOT EXISTS role            TEXT;

ALTER TABLE tender_competitors DROP CONSTRAINT IF EXISTS tender_competitors_outcome_check;
ALTER TABLE tender_competitors ADD CONSTRAINT tender_competitors_outcome_check
  CHECK (outcome IS NULL OR outcome IN ('laureat', 'non_retenu'));
