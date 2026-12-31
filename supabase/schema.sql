-- ============================================================
-- ArchiOffice SaaS — Schema Supabase PostgreSQL
-- À exécuter dans le SQL Editor du dashboard Supabase
-- ============================================================

-- Extensions
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ============================================================
-- 1. TENANTS (cabinets d'architecture)
-- ============================================================
CREATE TABLE IF NOT EXISTS tenants (
  id          UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  slug        TEXT UNIQUE NOT NULL,
  name        TEXT NOT NULL,
  plan        TEXT NOT NULL DEFAULT 'trial',
  trial_ends_at TIMESTAMPTZ DEFAULT (NOW() + INTERVAL '14 days'),
  stripe_customer_id TEXT,
  stripe_subscription_id TEXT,
  stancer_customer_id TEXT,
  stancer_subscription_id TEXT,
  -- Fermeture de cabinet demandée par un admin (RGPD, droit à l'effacement) :
  -- délai de grâce de 30 jours avant purge automatisée — server/tenantPurge.ts.
  deletion_requested_at TIMESTAMPTZ,
  deletion_requested_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  -- Suspension par le superadmin (litige, piratage) : cabinet bloqué pour tous
  -- ses membres, données conservées — supabase/migrate_tenant_suspension.sql.
  suspended_at TIMESTAMPTZ,
  suspended_by UUID,
  suspension_reason TEXT,
  -- Fonctions expérimentales activées par le superadmin, coupées par défaut —
  -- supabase/migrate_experimental_features.sql.
  experimental_features TEXT[] NOT NULL DEFAULT '{}',
  created_at  TIMESTAMPTZ DEFAULT NOW()
);

-- Billing events (payment history)
CREATE TABLE IF NOT EXISTS billing_events (
  id                 UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  tenant_id          UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  event_type         TEXT NOT NULL,
  stancer_payment_id TEXT,
  plan_id            TEXT,
  amount             INTEGER,
  status             TEXT DEFAULT 'pending',
  created_at         TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================
-- 2. PROFILES (utilisateurs liés à auth.users)
-- ============================================================
CREATE TABLE IF NOT EXISTS profiles (
  id          UUID REFERENCES auth.users(id) ON DELETE CASCADE PRIMARY KEY,
  tenant_id   UUID REFERENCES tenants(id) ON DELETE SET NULL,
  name        TEXT,
  role        TEXT DEFAULT 'user',
  system_role TEXT DEFAULT 'user',
  avatar      TEXT,
  sender_option TEXT,
  default_email_template TEXT,
  phone       TEXT,
  address     TEXT,
  job_title   TEXT,
  department  TEXT,
  -- Horodatage du consentement à la politique de confidentialité / CGU,
  -- capturé à l'inscription (case à cocher obligatoire, voir Register.tsx).
  terms_accepted_at TIMESTAMPTZ,
  -- Préférence personnelle : afficher ou non ses propres contacts personnels
  -- dans la liste — voir migrate_contacts_personal_visibility.sql.
  show_personal_contacts BOOLEAN NOT NULL DEFAULT true,
  -- Préférence personnelle : voir ou non les inspirations publiques des autres cabinets
  -- (migrate_inspiration_visibility.sql).
  show_public_inspirations BOOLEAN NOT NULL DEFAULT true,
  -- Signature de courrier personnelle — voir migrate_profile_mail_signature.sql.
  mail_signature TEXT,
  created_at  TIMESTAMPTZ DEFAULT NOW()
);

-- Appartenance aux cabinets — un architecte peut exercer dans plusieurs
-- structures (la sienne et une SCPA, un groupement...). `profiles` porte
-- l'identité (une ligne par personne, clé = compte auth) ; l'appartenance et
-- le rôle tenu, eux, sont par cabinet. Voir migrate_tenant_memberships.sql.
-- `profiles.tenant_id` reste le cabinet PAR DÉFAUT (celui sur lequel une
-- session s'ouvre), tenu synchrone avec `is_default` par
-- server/tenantMemberships.ts.
CREATE TABLE IF NOT EXISTS tenant_memberships (
  id          UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id     UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  tenant_id   UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  role        TEXT DEFAULT 'Member',
  system_role TEXT DEFAULT 'user',
  manager_id  UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  is_default  BOOLEAN NOT NULL DEFAULT FALSE,
  -- Adresse d'envoi personnelle dans CE cabinet (migrate_membership_sender_email.sql).
  sender_email TEXT,
  -- Coût horaire chargé dans CE cabinet, en centimes (migrate_time_phase_cost.sql).
  hourly_cost_cents INTEGER CHECK (hourly_cost_cents IS NULL OR hourly_cost_cents >= 0),
  created_at  TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (user_id, tenant_id)
);

-- Au plus un cabinet par défaut par personne, sans en imposer un.
CREATE UNIQUE INDEX IF NOT EXISTS idx_tenant_memberships_default
  ON tenant_memberships(user_id) WHERE is_default = TRUE;
CREATE INDEX IF NOT EXISTS idx_tenant_memberships_tenant ON tenant_memberships(tenant_id);
CREATE INDEX IF NOT EXISTS idx_tenant_memberships_user   ON tenant_memberships(user_id);

-- Créer automatiquement un profil à l'inscription. `email` est copié depuis
-- auth.users : sans lui, un compte né d'une connexion Google (qui ne passe
-- par aucune route applicative avant ce trigger) se retrouvait avec
-- `profiles.email` vide alors que l'adresse existe bien côté Auth — voir
-- server/routes/agencySetup.ts::adminRecipients(), qui contournait déjà ce
-- trou pour un seul appelant plutôt que de le fermer à la source.
-- `DO UPDATE ... COALESCE` (pas DO NOTHING) : une route applicative qui a
-- déjà upserté un profil plus riche avant que ce trigger s'exécute (course
-- possible entre l'INSERT dans auth.users et le retour de l'appel) garde ses
-- valeurs ; seul un email resté NULL est complété.
CREATE OR REPLACE FUNCTION handle_new_user()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN
  INSERT INTO profiles (id, name, email)
  VALUES (NEW.id, NEW.raw_user_meta_data->>'name', NEW.email)
  ON CONFLICT (id) DO UPDATE SET email = COALESCE(profiles.email, EXCLUDED.email);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION handle_new_user();

-- Demandes de rattachement à une agence existante (nouveau compte sans tenant
-- qui choisit "Rejoindre une agence existante" — validé par un admin du tenant)
CREATE TABLE IF NOT EXISTS join_requests (
  id          UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  tenant_id   UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  user_id     UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
  email       TEXT NOT NULL,
  name        TEXT,
  status      TEXT NOT NULL DEFAULT 'pending', -- pending | approved | rejected
  created_at  TIMESTAMPTZ DEFAULT NOW(),
  decided_at  TIMESTAMPTZ,
  decided_by  UUID REFERENCES auth.users(id)
);
CREATE UNIQUE INDEX IF NOT EXISTS join_requests_pending_user_idx
  ON join_requests(user_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS join_requests_tenant_idx ON join_requests(tenant_id);

-- ============================================================
-- 3. TABLES MÉTIER (toutes avec tenant_id)
-- ============================================================

CREATE TABLE IF NOT EXISTS contacts (
  id TEXT PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  prefix TEXT, first_name TEXT NOT NULL, middle_name TEXT, last_name TEXT NOT NULL,
  suffix TEXT, nickname TEXT, company_name TEXT, job_title TEXT, department TEXT,
  email_work TEXT, email_home TEXT, email_other TEXT, email TEXT,
  phone_mobile TEXT, phone_work TEXT, phone_home TEXT, phone_main TEXT,
  phone_fax_work TEXT, phone_fax_home TEXT, phone_pager TEXT, phone_other TEXT, phone TEXT,
  address_work_street TEXT, address_work_city TEXT, address_work_state TEXT,
  address_work_zip TEXT, address_work_country TEXT,
  address_home_street TEXT, address_home_city TEXT, address_home_state TEXT,
  address_home_zip TEXT, address_home_country TEXT,
  address TEXT, zip TEXT, city TEXT, state TEXT, country TEXT,
  candidatures TEXT, affaires TEXT, logo TEXT, ca_amount NUMERIC,
  electronic_signature TEXT, contact_references TEXT, tags TEXT,
  category TEXT, notes TEXT, birthday TEXT, website TEXT,
  created_at TEXT, created_by TEXT, siret TEXT, vat_number TEXT,
  market_number TEXT, market_amount_base NUMERIC,
  market_amount_options NUMERIC, market_amount_avenants NUMERIC
);

CREATE TABLE IF NOT EXISTS contact_categories (
  id TEXT PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  name TEXT NOT NULL,
  UNIQUE (tenant_id, name)
);

CREATE TABLE IF NOT EXISTS project_categories (
  id TEXT PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  name TEXT NOT NULL,
  UNIQUE (tenant_id, name)
);

CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  name TEXT NOT NULL, client TEXT NOT NULL, client_id TEXT,
  status TEXT NOT NULL, budget NUMERIC, category TEXT,
  start_date TEXT, end_date TEXT, description TEXT, image_url TEXT,
  project_code TEXT, address TEXT, client_siret TEXT, client_vat_number TEXT,
  client_email TEXT, is_public_client BOOLEAN DEFAULT false,
  reference TEXT, projet_detail TEXT, is_entreprise BOOLEAN DEFAULT false,
  nom_societe TEXT, rcs TEXT, representant TEXT, qualite TEXT,
  adresse_client TEXT, cp_client TEXT, ville_client TEXT,
  telephone TEXT, portable TEXT, email_client TEXT,
  adresse_terrain TEXT, cp_ville_terrain TEXT, ban_id_terrain TEXT,
  city_code_terrain TEXT, ref_cadastrale TEXT, zone_plu TEXT, surface_parcelle TEXT,
  nom_etablissement TEXT, avant_trav TEXT, apres_trav TEXT, type_et_cat TEXT, erp_calcul JSONB,
  type_projet TEXT, categorie_projet TEXT, surface_plancher TEXT,
  surface_plancher_ext TEXT, surface_erp TEXT, surface_ert TEXT,
  effectif_public TEXT, effectif_personnel TEXT, ind TEXT, date_modification TEXT,
  is_complete_mission BOOLEAN DEFAULT false, is_chantier BOOLEAN DEFAULT false, etudes_notes TEXT, chantier_notes TEXT,
  surface TEXT, construction_cost TEXT, remuneration TEXT, progression TEXT,
  project_manager TEXT, cotraitants TEXT, external_intervenants TEXT, entreprises TEXT,
  -- Disponible hors connexion (voir supabase/migrate_project_offline_enabled.sql) :
  -- cochée depuis la fiche projet, déclenche le préchargement en lecture seule
  -- des données du projet dans le cache Dexie du navigateur — jamais activée
  -- pour tous les projets à la fois, pour ne pas alourdir l'app sur les autres.
  offline_enabled BOOLEAN NOT NULL DEFAULT false,
  -- Registre bâtiments/phases du chantier (supabase/migrate_chantier_decoupage.sql)
  chantier_decoupage JSONB
);

CREATE TABLE IF NOT EXISTS project_categories_junction (
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  category_id TEXT REFERENCES project_categories(id) ON DELETE CASCADE,
  PRIMARY KEY (project_id, category_id)
);

CREATE TABLE IF NOT EXISTS team_members (
  id TEXT PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  name TEXT NOT NULL, role TEXT NOT NULL, email TEXT,
  avatar TEXT, system_role TEXT DEFAULT 'user',
  sender_option TEXT, default_email_template TEXT
);

CREATE TABLE IF NOT EXISTS project_team (
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  member_id TEXT REFERENCES team_members(id) ON DELETE CASCADE,
  PRIMARY KEY (project_id, member_id)
);

CREATE TABLE IF NOT EXISTS tenders (
  id TEXT PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  title TEXT NOT NULL, client TEXT NOT NULL,
  submission_deadline TEXT NOT NULL, status TEXT NOT NULL,
  value NUMERIC, notes TEXT, mandataire_id TEXT, type TEXT,
  surface NUMERIC, construction_cost NUMERIC, honoraires_percent NUMERIC,
  complexity_rate NUMERIC, base_fee_percent NUMERIC, miqcp_assessment TEXT,
  mandatory_visit BOOLEAN DEFAULT false, visit_date TEXT,
  withdrawal_deadline TEXT, archived BOOLEAN DEFAULT false,
  ville_execution TEXT, description TEXT,
  dce_url TEXT, -- adresse du DCE sur le profil d'acheteur : voir migrate_tender_dce_url.sql
  contact_email TEXT, -- mail de contact lu dans l'avis : voir migrate_tender_contact_email.sql
  adresse_terrain TEXT, site_lat DOUBLE PRECISION, site_lon DOUBLE PRECISION,
  resultat_consultation JSONB -- courrier de non-retenue : voir migrate_tender_resultat_consultation.sql
);

CREATE TABLE IF NOT EXISTS tender_specialties (
  id TEXT PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  tender_id TEXT REFERENCES tenders(id) ON DELETE CASCADE,
  specialty_name TEXT NOT NULL, contact_id TEXT,
  -- Cotraitant du groupement ou sous-traitant (voir migrate_contrats_moe_acceptation.sql)
  role TEXT NOT NULL DEFAULT 'cotraitant' CONSTRAINT proposal_specialties_role_check CHECK (role IN ('cotraitant', 'sous_traitant'))
);

-- Dossier de candidature d'un appel d'offres — voir migrate_tender_dossier.sql
CREATE TABLE IF NOT EXISTS tender_competitors (
  id TEXT PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  tender_id TEXT REFERENCES tenders(id) ON DELETE CASCADE NOT NULL,
  name TEXT NOT NULL, info TEXT,
  risk_level TEXT NOT NULL DEFAULT 'moyen' CHECK (risk_level IN ('faible', 'moyen', 'eleve')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_tender_competitors_tender ON tender_competitors(tenant_id, tender_id);

CREATE TABLE IF NOT EXISTS tender_evaluation_criteria (
  id TEXT PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  tender_id TEXT REFERENCES tenders(id) ON DELETE CASCADE NOT NULL,
  label TEXT NOT NULL, weight_pct NUMERIC NOT NULL DEFAULT 0, sort_order INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_tender_eval_criteria_tender ON tender_evaluation_criteria(tenant_id, tender_id);

CREATE TABLE IF NOT EXISTS tender_pieces (
  id TEXT PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  tender_id TEXT REFERENCES tenders(id) ON DELETE CASCADE NOT NULL,
  section TEXT NOT NULL DEFAULT 'candidature' CHECK (section IN ('candidature', 'offre_technique', 'offre_financiere')),
  label TEXT NOT NULL, obligatoire BOOLEAN NOT NULL DEFAULT TRUE, quantity_required INTEGER,
  status TEXT NOT NULL DEFAULT 'a_fournir' CHECK (status IN ('a_fournir', 'fournie', 'detectee_ia')),
  source_hint TEXT, document_id TEXT REFERENCES documents(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_tender_pieces_tender ON tender_pieces(tenant_id, tender_id);

CREATE TABLE IF NOT EXISTS tender_references (
  id TEXT PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  tender_id TEXT REFERENCES tenders(id) ON DELETE CASCADE NOT NULL,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  custom_reference_id UUID REFERENCES custom_references(id) ON DELETE CASCADE,
  required BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (project_id IS NOT NULL OR custom_reference_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_tender_references_tender ON tender_references(tenant_id, tender_id);

CREATE TABLE IF NOT EXISTS tender_methodology_notes (
  id TEXT PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  tender_id TEXT REFERENCES tenders(id) ON DELETE CASCADE NOT NULL,
  title TEXT NOT NULL, content TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'a_rediger' CHECK (status IN ('a_rediger', 'redige')),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_tender_methodology_tender ON tender_methodology_notes(tenant_id, tender_id, sort_order);

CREATE TABLE IF NOT EXISTS tender_activity_notes (
  id TEXT PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  tender_id TEXT REFERENCES tenders(id) ON DELETE CASCADE NOT NULL,
  author_name TEXT NOT NULL, content TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_tender_activity_notes_tender ON tender_activity_notes(tenant_id, tender_id, created_at);

CREATE TABLE IF NOT EXISTS proposals (
  id TEXT PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  title TEXT NOT NULL, client_id TEXT REFERENCES contacts(id), amount NUMERIC, status TEXT NOT NULL,
  type_moa TEXT CONSTRAINT proposals_type_moa_check CHECK (type_moa IN ('prive', 'public', 'copropriete')),
  description TEXT, created_at TEXT, reference TEXT, projet_detail TEXT,
  is_entreprise BOOLEAN DEFAULT false, nom_societe TEXT, rcs TEXT,
  representant TEXT, qualite TEXT, adresse_client TEXT, cp_client TEXT,
  ville_client TEXT, telephone TEXT, portable TEXT, email_client TEXT,
  adresse_terrain TEXT, cp_ville_terrain TEXT, ref_cadastrale TEXT,
  feasibility_indice TEXT, feasibility_issue_date DATE,
  zone_plu TEXT, surface_parcelle TEXT, nom_etablissement TEXT,
  avant_trav TEXT, apres_trav TEXT, type_et_cat TEXT, type_projet TEXT,
  categorie_projet TEXT, surface_plancher TEXT, surface_plancher_ext TEXT,
  surface_erp TEXT, surface_ert TEXT, effectif_public TEXT,
  effectif_personnel TEXT, ind TEXT, date_modification TEXT,
  project_code TEXT, project_number TEXT, project_status TEXT,
  keywords TEXT, notes TEXT, site_name TEXT, site_description TEXT,
  site_id TEXT, site_address_1 TEXT, site_address_2 TEXT, site_address_3 TEXT,
  site_postbox TEXT, site_city TEXT, site_state TEXT, site_postcode TEXT,
  site_country TEXT, site_gross_perimeter TEXT, site_gross_area TEXT,
  building_name TEXT, building_description TEXT, building_id TEXT,
  contact_fullname TEXT, contact_prefixtitle TEXT, contact_givenname TEXT,
  contact_middlename TEXT, contact_familyname TEXT, contact_suffixtitle TEXT,
  contact_nameorder TEXT, contact_id TEXT, contact_role TEXT,
  contact_department TEXT, contact_company TEXT, contact_companycode TEXT,
  contact_fulladdress TEXT, contact_address_1 TEXT, contact_address_2 TEXT,
  contact_address_3 TEXT, contact_postbox TEXT, contact_city TEXT,
  contact_state TEXT, contact_postcode TEXT, contact_country TEXT,
  contact_email TEXT, contact_phone TEXT, contact_fax TEXT, contact_web TEXT,
  cad_technician_fullname TEXT, cad_technician_prefixtitle TEXT,
  cad_technician_givenname TEXT, cad_technician_middlename TEXT,
  cad_technician_familyname TEXT, cad_technician_suffixtitle TEXT,
  cad_technician_nameorder TEXT, client_fullname TEXT, client_prefixtitle TEXT,
  client_givenname TEXT, client_middlename TEXT, client_familyname TEXT,
  client_suffixtitle TEXT, client_nameorder TEXT, client_company TEXT,
  client_fulladdress TEXT, client_address_1 TEXT, client_address_2 TEXT,
  client_address_3 TEXT, client_postbox TEXT, client_city TEXT,
  client_state TEXT, client_postcode TEXT, client_country TEXT,
  client_email TEXT, client_phone TEXT, client_fax TEXT,
  ed_report_header TEXT, custom_building TEXT, custom_architect TEXT,
  custom_client TEXT, fee_distribution TEXT, construction_cost_num NUMERIC,
  construction_cost NUMERIC DEFAULT 0, ratio_rehab NUMERIC DEFAULT 0, ratio_extension NUMERIC DEFAULT 0,
  ratio_comment TEXT,
  complexity_rate NUMERIC, base_fee_percent NUMERIC, exe_fee_percent NUMERIC,
  comp_fee_percent NUMERIC, vat_rate NUMERIC, decimal_precision INTEGER,
  miqcp_assessment TEXT, parcelles_selection TEXT, is_erp BOOLEAN, illustrations TEXT,
  operation_nature TEXT, surface_existante TEXT, surface_rehabilitee TEXT,
  fee_gross NUMERIC, fee_rounding TEXT, discount_mode TEXT, discount_value NUMERIC,
  mission_scope TEXT, scope_share_pct NUMERIC, planning TEXT
);

CREATE TABLE IF NOT EXISTS proposal_specialties (
  id TEXT PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  proposal_id TEXT REFERENCES proposals(id) ON DELETE CASCADE,
  specialty_name TEXT NOT NULL, contact_id TEXT
);

-- Étude de faisabilité d'une proposition (voir migrate_proposal_feasibility.sql)
CREATE TABLE IF NOT EXISTS proposal_feasibility_sections (
  id TEXT PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  proposal_id TEXT REFERENCES proposals(id) ON DELETE CASCADE NOT NULL,
  title TEXT NOT NULL, content TEXT NOT NULL DEFAULT '', instructions TEXT NOT NULL DEFAULT '',
  illustrations JSONB NOT NULL DEFAULT '[]'::jsonb,
  attachment_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL DEFAULT 'a_rediger' CHECK (status IN ('a_rediger', 'redige')),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_proposal_feasibility_proposal ON proposal_feasibility_sections(tenant_id, proposal_id, sort_order);

CREATE TABLE IF NOT EXISTS milestones (
  id TEXT PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  project_id TEXT, proposal_id TEXT, tender_id TEXT,
  title TEXT NOT NULL, due_date TEXT NOT NULL, completed BOOLEAN DEFAULT false,
  duration_days INTEGER, dependencies TEXT
);
CREATE INDEX IF NOT EXISTS idx_milestones_tenant_project ON milestones(tenant_id, project_id);

CREATE TABLE IF NOT EXISTS invoices (
  id TEXT PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  invoice_number TEXT, project_id TEXT REFERENCES projects(id) ON DELETE SET NULL, amount NUMERIC,
  tax_amount NUMERIC, total_amount NUMERIC, status TEXT NOT NULL,
  due_date TEXT, issue_date TEXT, description TEXT, created_at TEXT,
  seller_name TEXT, seller_address TEXT, seller_siret TEXT,
  seller_vat_number TEXT, seller_iban TEXT, seller_bic TEXT,
  vat_rate NUMERIC, zoho_invoice_id TEXT, invoice_type TEXT DEFAULT 'standard',
  mission_id TEXT, mission_name TEXT, advancement_pct NUMERIC DEFAULT 0,
  -- Double numérotation : affaire_invoice_number est une référence métier
  -- complémentaire par affaire (ex: "26014-ACO-02"), jamais un remplacement
  -- de invoice_number (le numéro légal séquentiel ci-dessus). phases porte
  -- la ventilation par phase de mission d'un acompte, même forme que
  -- notes_honoraires.phases : [{phase_id, phase_name, avancement_pct, montant_phase}]
  affaire_invoice_number TEXT, phases jsonb DEFAULT '[]',
  -- Maître d'Ouvrage de la facture — voir migrate_invoice_client_link.sql.
  client_id TEXT REFERENCES contacts(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_invoices_tenant_project ON invoices(tenant_id, project_id);
CREATE INDEX IF NOT EXISTS idx_invoices_client_id ON invoices(client_id);
-- Deux factures d'un même cabinet ne portent jamais le même numéro. Index
-- partiel : une facture en cours de synchronisation avec un connecteur
-- comptable n'a pas encore de numéro (voir migrate_accounting_sync.sql).
CREATE UNIQUE INDEX IF NOT EXISTS idx_invoices_tenant_invoice_number
  ON invoices(tenant_id, invoice_number) WHERE invoice_number IS NOT NULL;

-- ── Numérotation atomique des devis, notes d'honoraires et factures ─────────
-- Reprise de supabase/migrate_atomic_document_numbering.sql (voir ce fichier
-- pour le détail). Une série par cabinet ET par année ; l'incrément se fait
-- dans un seul UPDATE ... RETURNING, sous verrou de ligne Postgres : deux
-- créations simultanées ne reçoivent jamais la même valeur.
-- Séries : 'invoice', 'proposal', 'note_honoraires', 'acompte:<projet>'.
CREATE TABLE IF NOT EXISTS document_sequences (
  tenant_id  UUID   NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  series     TEXT   NOT NULL,
  year       INT    NOT NULL DEFAULT 0,
  last_value BIGINT NOT NULL DEFAULT 0 CHECK (last_value >= 0),
  PRIMARY KEY (tenant_id, series, year)
);
-- Table réservée au serveur (service role) : RLS activée sans aucune politique.
ALTER TABLE document_sequences ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION document_sequence_seed(p_tenant_id UUID, p_series TEXT, p_year INT)
RETURNS BIGINT LANGUAGE plpgsql AS $$
DECLARE
  v_max   BIGINT := 0;
  v_count BIGINT := 0;
  v_re    TEXT := '-' || p_year || '-(\d{1,9})\s*$';
BEGIN
  IF p_series = 'invoice' THEN
    SELECT COALESCE(max((regexp_match(invoice_number, v_re))[1]::BIGINT), 0)
      INTO v_max FROM invoices WHERE tenant_id = p_tenant_id;
  ELSIF p_series = 'proposal' THEN
    SELECT COALESCE(max((regexp_match(reference, v_re))[1]::BIGINT), 0)
      INTO v_max FROM proposals WHERE tenant_id = p_tenant_id;
  ELSIF p_series = 'note_honoraires' THEN
    SELECT COALESCE(max((regexp_match(numero, v_re))[1]::BIGINT), 0)
      INTO v_max FROM notes_honoraires WHERE tenant_id = p_tenant_id;
  ELSIF p_series LIKE 'acompte:%' THEN
    SELECT count(*) INTO v_count FROM invoices
      WHERE tenant_id = p_tenant_id
        AND project_id = substring(p_series FROM 9)::UUID
        AND invoice_type = 'acompte';
    RETURN v_count;
  ELSE
    RAISE EXCEPTION 'Série de numérotation inconnue : %', p_series;
  END IF;
  RETURN v_max;
END;
$$;

CREATE OR REPLACE FUNCTION next_document_number(p_tenant_id UUID, p_series TEXT, p_year INT)
RETURNS BIGINT LANGUAGE plpgsql AS $$
DECLARE
  v_next BIGINT;
  v_year INT := CASE WHEN p_series LIKE 'acompte:%' THEN 0 ELSE p_year END;
BEGIN
  -- Amorçage à la première demande seulement (ON CONFLICT couvre deux
  -- premiers appels simultanés).
  IF NOT EXISTS (SELECT 1 FROM document_sequences WHERE tenant_id = p_tenant_id AND series = p_series AND year = v_year) THEN
    INSERT INTO document_sequences (tenant_id, series, year, last_value)
    VALUES (p_tenant_id, p_series, v_year, document_sequence_seed(p_tenant_id, p_series, v_year))
    ON CONFLICT (tenant_id, series, year) DO NOTHING;
  END IF;

  UPDATE document_sequences SET last_value = last_value + 1
  WHERE tenant_id = p_tenant_id AND series = p_series AND year = v_year
  RETURNING last_value INTO v_next;

  RETURN v_next;
END;
$$;

-- Réservées au serveur : un compte connecté ne doit pas pouvoir faire avancer
-- la séquence d'un autre cabinet par l'API REST.
REVOKE ALL ON FUNCTION document_sequence_seed(UUID, TEXT, INT) FROM PUBLIC;
REVOKE ALL ON FUNCTION next_document_number(UUID, TEXT, INT) FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION document_sequence_seed(UUID, TEXT, INT) FROM anon;
    REVOKE ALL ON FUNCTION next_document_number(UUID, TEXT, INT) FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON FUNCTION document_sequence_seed(UUID, TEXT, INT) FROM authenticated;
    REVOKE ALL ON FUNCTION next_document_number(UUID, TEXT, INT) FROM authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION document_sequence_seed(UUID, TEXT, INT) TO service_role;
    GRANT EXECUTE ON FUNCTION next_document_number(UUID, TEXT, INT) TO service_role;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS invoice_items (
  id TEXT PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  invoice_id TEXT REFERENCES invoices(id) ON DELETE CASCADE,
  description TEXT, quantity NUMERIC, unit_price NUMERIC, vat_rate NUMERIC
);

CREATE TABLE IF NOT EXISTS project_cotraitants (
  id TEXT PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  specialty TEXT NOT NULL, contact_id TEXT
);

CREATE TABLE IF NOT EXISTS project_stakeholders (
  id TEXT PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL, role TEXT NOT NULL, contact_id TEXT
);

CREATE TABLE IF NOT EXISTS project_lots (
  id TEXT PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  lot_number TEXT NOT NULL, lot_title TEXT NOT NULL, contact_id TEXT,
  rge_required BOOLEAN NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL, start_date TEXT NOT NULL, end_date TEXT NOT NULL,
  progress INTEGER DEFAULT 0,
  -- JSON serialisé (["id1","id2"]), pas un tableau Postgres : le type est
  -- partagé avec milestones.dependencies et rejoué verbatim par le sync
  -- desktop. GET /api/tasks le normalise en string[] avant de le rendre.
  dependencies TEXT,
  status TEXT DEFAULT 'todo', due_date TEXT,
  description TEXT,
  -- TEXT sans FK, comme project_members.user_id et time_entries.user_id.
  assignee_id TEXT,
  priority TEXT DEFAULT 'normal',
  created_at TIMESTAMPTZ DEFAULT NOW(), created_by TEXT,
  CONSTRAINT tasks_status_check   CHECK (status   IS NULL OR status   IN ('todo','in_progress','review','done')),
  CONSTRAINT tasks_priority_check CHECK (priority IS NULL OR priority IN ('low','normal','high','urgent'))
);
CREATE INDEX IF NOT EXISTS idx_tasks_tenant_project  ON tasks(tenant_id, project_id);
CREATE INDEX IF NOT EXISTS idx_tasks_tenant_assignee ON tasks(tenant_id, assignee_id);
CREATE INDEX IF NOT EXISTS idx_tasks_tenant_status   ON tasks(tenant_id, status);

-- Journal des appels téléphoniques, attribués à un collaborateur
-- (supabase/migrate_phone_calls.sql, server/routes/phoneCalls.ts).
CREATE TABLE IF NOT EXISTS phone_calls (
  id TEXT PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  direction TEXT NOT NULL DEFAULT 'entrant'
    CONSTRAINT phone_calls_direction_check CHECK (direction IN ('entrant', 'sortant')),
  called_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  duration_minutes INTEGER
    CONSTRAINT phone_calls_duration_check CHECK (duration_minutes IS NULL OR duration_minutes >= 0),
  caller_name TEXT,
  caller_company TEXT,
  caller_phone TEXT,
  caller_email TEXT,
  contact_id TEXT REFERENCES contacts(id) ON DELETE SET NULL,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  subject TEXT NOT NULL,
  notes TEXT,
  -- TEXT sans FK, comme tasks.assignee_id.
  assignee_id TEXT,
  status TEXT NOT NULL DEFAULT 'a_traiter'
    CONSTRAINT phone_calls_status_check CHECK (status IN ('a_traiter', 'en_cours', 'traite')),
  priority TEXT NOT NULL DEFAULT 'normal'
    CONSTRAINT phone_calls_priority_check CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  callback_due DATE,
  task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_phone_calls_tenant_assignee ON phone_calls(tenant_id, assignee_id);
CREATE INDEX IF NOT EXISTS idx_phone_calls_tenant_status   ON phone_calls(tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_phone_calls_tenant_called   ON phone_calls(tenant_id, called_at DESC);
CREATE INDEX IF NOT EXISTS idx_phone_calls_tenant_project  ON phone_calls(tenant_id, project_id);

-- Registre du courrier postal entrant et sortant
-- (supabase/migrate_courriers.sql, server/routes/courriers.ts).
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

CREATE TABLE IF NOT EXISTS ordres_de_service (
  id TEXT PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  project_id TEXT, os_number TEXT NOT NULL, march_number TEXT,
  title TEXT NOT NULL, date TEXT NOT NULL, description TEXT,
  lot TEXT, status TEXT DEFAULT 'draft', type TEXT DEFAULT 'travaux',
  maitrise_oeuvre_adresse TEXT, entreprise TEXT, origine_demande TEXT,
  montant_marche_ht NUMERIC, objet TEXT, date_fourniture TEXT,
  article_ccap TEXT, incidences_delais_type TEXT, incidences_delais_details TEXT,
  incidences_couts_type TEXT, montant_devis_presente NUMERIC,
  montant_devis_accepte NUMERIC, date_signature TEXT
);
CREATE INDEX IF NOT EXISTS idx_ordres_de_service_tenant_project ON ordres_de_service(tenant_id, project_id);
-- Marchés visés par un OS adressé à plusieurs entreprises, FTM et devis de travaux
-- modificatifs : supabase/migrate_os_multi_entreprises_ftm.sql

-- pageformat/meetingnotes/nextmeeting predate this schema's snake_case
-- convention: the columns were created unquoted from camelCase source, so
-- Postgres folded them to all-lowercase with no underscore rather than the
-- page_format/meeting_notes/next_meeting this file used to (wrongly) claim.
-- Keep the names below in sync with the live DB, not with what "should" be
-- there — server/routes/siteReports.ts maps to/from camelCase at the API
-- boundary instead.
CREATE TABLE IF NOT EXISTS site_reports (
  id TEXT PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  project_id TEXT, date TEXT NOT NULL, report_number INTEGER NOT NULL,
  pageformat TEXT, stakeholders TEXT, companies TEXT,
  meetingnotes TEXT, nextmeeting TEXT, meteo TEXT,
  temperature TEXT, effectif_total TEXT,
  attendance JSONB DEFAULT '[]', statut TEXT NOT NULL DEFAULT 'brouillon',
  decisions JSONB DEFAULT '[]',
  -- Suivi par lot (page 2 du CR : présence P/R/AE/ANE, effectif, retards,
  -- intempéries, lieu) — supabase/migrate_site_report_lot_tracking.sql
  lot_tracking JSONB DEFAULT '[]',
  -- Heure de convocation par défaut (HH:MM) — supabase/migrate_site_report_heure_convocation.sql
  heure_convocation TEXT,
  -- Bâtiment et phase du chantier visés (supabase/migrate_chantier_decoupage.sql)
  batiment_id TEXT, phase_id TEXT
);
CREATE INDEX IF NOT EXISTS idx_site_reports_tenant_project ON site_reports(tenant_id, project_id);

CREATE TABLE IF NOT EXISTS site_report_notes (
  id TEXT PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  report_id TEXT REFERENCES site_reports(id) ON DELETE CASCADE,
  category TEXT NOT NULL, note_number INTEGER NOT NULL,
  responsible_company TEXT, issue_date TEXT NOT NULL,
  due_date TEXT, realization_date TEXT, status TEXT DEFAULT 'open',
  text TEXT, lot_concerne TEXT, photo_url TEXT, position TEXT,
  description TEXT, statut TEXT,
  photos TEXT[] NOT NULL DEFAULT '{}'
);

-- Croquis de réunion et de compte-rendu (supabase/migrate_croquis.sql).
-- `meeting_id` : la clé vers `meetings` n'est PAS posée ici. Cette table n'est créée que par
-- migrate_add_meetings.sql, rejouée après ce fichier sur un poste local neuf ; migrate_croquis.sql
-- ajoute la clé `croquis_meeting_id_fkey` une fois `meetings` présente.
CREATE TABLE IF NOT EXISTS croquis (
  id TEXT PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  meeting_id TEXT,
  site_report_id TEXT REFERENCES site_reports(id) ON DELETE CASCADE,
  title TEXT NOT NULL DEFAULT 'Croquis',
  scene JSONB NOT NULL DEFAULT '{"version":1,"elements":[]}'::jsonb,
  bg_path TEXT,
  bg_opacity REAL NOT NULL DEFAULT 0.35 CHECK (bg_opacity >= 0.05 AND bg_opacity <= 1),
  bg_width INTEGER, bg_height INTEGER,
  preview_path TEXT,
  created_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT croquis_one_parent CHECK (meeting_id IS NULL OR site_report_id IS NULL)
);
CREATE INDEX IF NOT EXISTS idx_croquis_tenant_meeting ON croquis(tenant_id, meeting_id) WHERE meeting_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_croquis_tenant_site_report ON croquis(tenant_id, site_report_id) WHERE site_report_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_croquis_tenant_project ON croquis(tenant_id, project_id);
CREATE INDEX IF NOT EXISTS idx_site_report_notes_tenant_report ON site_report_notes(tenant_id, report_id);

CREATE TABLE IF NOT EXISTS documents (
  id TEXT PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  project_id TEXT, name TEXT NOT NULL, category TEXT NOT NULL,
  phase TEXT,
  version INTEGER DEFAULT 1, file_url TEXT NOT NULL,
  uploaded_by TEXT, uploaded_at TEXT NOT NULL, description TEXT,
  contact_id TEXT, contact_name TEXT,
  validation_status TEXT DEFAULT 'pending', validation_comments TEXT
);
CREATE INDEX IF NOT EXISTS idx_documents_tenant_project ON documents(tenant_id, project_id);

CREATE TABLE IF NOT EXISTS document_versions (
  id TEXT PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  document_id TEXT REFERENCES documents(id) ON DELETE CASCADE,
  version INTEGER NOT NULL, file_url TEXT NOT NULL,
  uploaded_by TEXT, uploaded_at TEXT NOT NULL, description TEXT
);
CREATE INDEX IF NOT EXISTS idx_document_versions_tenant_document ON document_versions(tenant_id, document_id);

CREATE TABLE IF NOT EXISTS visas (
  id TEXT PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  project_id TEXT, title TEXT NOT NULL, date TEXT NOT NULL,
  status TEXT DEFAULT 'pending', comments TEXT, document_url TEXT,
  lot_id TEXT
);
CREATE INDEX IF NOT EXISTS idx_visas_tenant_project ON visas(tenant_id, project_id);

CREATE TABLE IF NOT EXISTS receptions (
  id TEXT PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  project_id TEXT, date TEXT NOT NULL, type TEXT NOT NULL,
  has_reserves BOOLEAN DEFAULT false, reserves_count INTEGER DEFAULT 0,
  document_url TEXT
);
CREATE INDEX IF NOT EXISTS idx_receptions_tenant_project ON receptions(tenant_id, project_id);

CREATE TABLE IF NOT EXISTS plans (
  id TEXT PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  project_id TEXT, name TEXT NOT NULL, file_url TEXT NOT NULL,
  uploaded_at TEXT NOT NULL,
  index TEXT, version INTEGER DEFAULT 1, parent_id TEXT, category TEXT
);
CREATE INDEX IF NOT EXISTS idx_plans_tenant_project ON plans(tenant_id, project_id);

CREATE TABLE IF NOT EXISTS inspiration_boards (
  id TEXT PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE NOT NULL,
  title TEXT NOT NULL,
  description TEXT,
  phase TEXT NOT NULL DEFAULT 'ESQ',
  format TEXT NOT NULL DEFAULT 'A3L',
  layout TEXT NOT NULL DEFAULT 'grid',
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_inspiration_boards_tenant_project ON inspiration_boards(tenant_id, project_id);

CREATE TABLE IF NOT EXISTS study_boards (
  id          TEXT PRIMARY KEY,
  tenant_id   UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title       TEXT NOT NULL,
  scene       JSONB NOT NULL DEFAULT '{"version":1,"nodes":[],"edges":[]}'::jsonb,
  revision    INTEGER NOT NULL DEFAULT 1,
  created_by  TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_study_boards_tenant_project ON study_boards (tenant_id, project_id);

CREATE TABLE IF NOT EXISTS inspiration_items (
  id TEXT PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  title TEXT,
  caption TEXT,
  phase TEXT NOT NULL DEFAULT 'ESQ',
  category TEXT NOT NULL DEFAULT 'architecture',
  file_url TEXT,
  source_url TEXT,
  storage_backend TEXT,
  origin_item_id TEXT,
  -- 'public' : visible par les autres cabinets, via le serveur seulement (migrate_inspiration_visibility.sql).
  visibility TEXT NOT NULL DEFAULT 'private' CONSTRAINT inspiration_items_visibility_check CHECK (visibility IN ('private', 'public')),
  tags TEXT[] NOT NULL DEFAULT '{}',
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT inspiration_item_has_source CHECK (file_url IS NOT NULL OR source_url IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_inspiration_items_tenant_project ON inspiration_items(tenant_id, project_id);

CREATE TABLE IF NOT EXISTS inspiration_board_items (
  id TEXT PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE NOT NULL,
  board_id TEXT REFERENCES inspiration_boards(id) ON DELETE CASCADE NOT NULL,
  item_id TEXT REFERENCES inspiration_items(id) ON DELETE CASCADE NOT NULL,
  position_x NUMERIC,
  position_y NUMERIC,
  width NUMERIC,
  height NUMERIC,
  rotation NUMERIC NOT NULL DEFAULT 0,
  z_index INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(board_id, item_id)
);
CREATE INDEX IF NOT EXISTS idx_inspiration_board_items_tenant_project ON inspiration_board_items(tenant_id, project_id);

CREATE TABLE IF NOT EXISTS reserves (
  id TEXT PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  project_id TEXT, reception_id TEXT, title TEXT NOT NULL,
  batiment TEXT, local TEXT, status TEXT DEFAULT 'A faire',
  lots TEXT, entreprises TEXT, created_at TEXT, due_date TEXT,
  plan_id TEXT, x NUMERIC, y NUMERIC, number INTEGER
);
CREATE INDEX IF NOT EXISTS idx_reserves_tenant_project ON reserves(tenant_id, project_id);

CREATE TABLE IF NOT EXISTS dpgf_items (
  id TEXT PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  project_id TEXT, designation TEXT NOT NULL, unite TEXT NOT NULL,
  quantite_prevue NUMERIC NOT NULL, prix_unitaire_ht NUMERIC NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_dpgf_items_tenant_project ON dpgf_items(tenant_id, project_id);

CREATE TABLE IF NOT EXISTS project_phase_history (
  id TEXT PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE NOT NULL,
  phase TEXT NOT NULL,
  entered_at TEXT NOT NULL,
  exited_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_project_phase_history_tenant_project ON project_phase_history(tenant_id, project_id);

CREATE TABLE IF NOT EXISTS situations (
  id TEXT PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  project_id TEXT, numero_situation INTEGER NOT NULL,
  date_situation TEXT NOT NULL, etat TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_situations_tenant_project ON situations(tenant_id, project_id);

CREATE TABLE IF NOT EXISTS detail_situations (
  id TEXT PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  situation_id TEXT REFERENCES situations(id) ON DELETE CASCADE,
  dpgf_item_id TEXT, pourcentage_avancement NUMERIC NOT NULL
);

CREATE TABLE IF NOT EXISTS cctps (
  id TEXT PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  project_id TEXT, data TEXT
);

CREATE TABLE IF NOT EXISTS dpgfs (
  id TEXT PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  project_id TEXT, cctp_id TEXT, data TEXT,
  -- Compteur incrémenté par le déclencheur dpgfs_bump_revision à chaque changement de `data`
  -- (voir migrate_dpgfs_revision.sql) : sert aux écritures conditionnelles.
  revision BIGINT NOT NULL DEFAULT 0
);

CREATE OR REPLACE FUNCTION dpgfs_bump_revision() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.data IS DISTINCT FROM OLD.data THEN
    NEW.revision := OLD.revision + 1;
  ELSE
    NEW.revision := OLD.revision;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS dpgfs_bump_revision ON dpgfs;
CREATE TRIGGER dpgfs_bump_revision
  BEFORE UPDATE ON dpgfs
  FOR EACH ROW EXECUTE FUNCTION dpgfs_bump_revision();

CREATE TABLE IF NOT EXISTS dpgf_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  project_id TEXT NOT NULL,
  dpgf_id TEXT REFERENCES dpgfs(id) ON DELETE CASCADE NOT NULL,
  label TEXT NOT NULL, phase TEXT, version TEXT,
  document JSONB NOT NULL, created_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_dpgf_versions_project ON dpgf_versions(tenant_id, project_id, created_at DESC);

CREATE TABLE IF NOT EXISTS settings (
  id TEXT PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL UNIQUE,
  agency_name TEXT, address TEXT, phone TEXT, email TEXT,
  siret TEXT, ape TEXT, vat_number TEXT, currency TEXT, language TEXT,
  sender_option TEXT, default_email_template TEXT, logo_url TEXT,
  seller_iban TEXT, seller_bic TEXT,
  -- Apparence des documents générés (voir migrate_add_document_theme.sql) ; NULL = charte sobre en gris.
  document_theme JSONB,
  -- Acceptation d'un marché public : demander s'il faut créer le contrat, ou importer les pièces signées.
  contrat_marche_public TEXT NOT NULL DEFAULT 'demander' CONSTRAINT settings_contrat_marche_public_check CHECK (contrat_marche_public IN ('demander', 'importer')),
  smtp_host TEXT, smtp_port TEXT, smtp_user TEXT, smtp_pass TEXT,
  zoho_client_id TEXT, zoho_client_secret TEXT, zoho_org_id TEXT,
  zoho_data_center TEXT, zoho_refresh_token TEXT,
  -- Books keeps its own refresh token: an OAuth consent only grants the scopes
  -- its own flow asked for, so the Invoice and Books tokens can't be shared.
  zoho_books_org_id TEXT, zoho_books_refresh_token TEXT,
  num_prefix_devis TEXT DEFAULT 'DEVIS',
  num_prefix_facture TEXT DEFAULT 'FAC',
  num_prefix_honoraires TEXT DEFAULT 'NH',
  num_prefix_affaire TEXT,
  num_affaire_sep_prefix BOOLEAN,
  num_affaire_sep_seq BOOLEAN,
  num_affaire_digits SMALLINT,
  onboarding_completed_at TIMESTAMPTZ,
  architect_name TEXT, oa_number TEXT
);

-- Project Templates
CREATE TABLE IF NOT EXISTS project_templates (
  id TEXT PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  default_status TEXT DEFAULT 'Planning',
  default_budget NUMERIC DEFAULT 0,
  default_description TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  -- migrate_project_templates_structure.sql : trame complète de l'affaire
  operation_type TEXT CHECK (operation_type IS NULL OR operation_type IN ('neuf', 'rehabilitation', 'extension', 'maison_individuelle', 'permis_seul', 'autre')),
  marche_type TEXT CHECK (marche_type IS NULL OR marche_type IN ('prive', 'public')),
  default_lots JSONB NOT NULL DEFAULT '[]'::jsonb,
  default_milestones JSONB NOT NULL DEFAULT '[]'::jsonb,
  default_tasks JSONB NOT NULL DEFAULT '[]'::jsonb,
  -- migrate_project_templates_missions.sql : répartition des missions MOE
  default_missions JSONB NOT NULL DEFAULT '[]'::jsonb,
  catalog_key TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS project_templates_tenant_catalog_key_idx
  ON project_templates (tenant_id, catalog_key) WHERE catalog_key IS NOT NULL;

-- ACT Data (Analyse Comparative des Offres)
CREATE TABLE IF NOT EXISTS act_data (
  id TEXT PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  project_id TEXT NOT NULL,
  companies JSONB DEFAULT '[]',
  lots JSONB DEFAULT '[]',
  scoring_criteria JSONB DEFAULT '[]',
  weights JSONB DEFAULT '{}',
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- DET Data (Comptes Rendus de Réunions)
-- Tables complémentaires DPGF/CCTP
CREATE TABLE IF NOT EXISTS lignes_ouvrages (
  id TEXT PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  lot_id TEXT, designation TEXT, unite TEXT,
  quantite NUMERIC, prix_unitaire NUMERIC, article_id TEXT
);

CREATE TABLE IF NOT EXISTS articles_type (
  id TEXT PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  designation TEXT, unite TEXT, prix_unitaire NUMERIC, categorie TEXT,
  associes JSONB NOT NULL DEFAULT '[]'::jsonb  -- postes associés (migrate_articles_associes.sql)
);

CREATE TABLE IF NOT EXISTS project_members (
  id         TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id    TEXT NOT NULL,
  role       TEXT NOT NULL DEFAULT 'member',
  tenant_id  UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(project_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_project_members_project_id ON project_members(project_id);
CREATE INDEX IF NOT EXISTS idx_project_members_tenant_id  ON project_members(tenant_id);

-- Partage d'une affaire avec un confrère (supabase/migrate_project_shares.sql,
-- server/projectShares/). Aucun droit par défaut : ce qui n'est pas accordé est invisible.
CREATE TABLE IF NOT EXISTS project_shares (
  id            TEXT PRIMARY KEY,
  tenant_id     UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  project_id    TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id       TEXT NOT NULL,
  email         TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'active',
  invited_by    TEXT,
  created_at    TIMESTAMPTZ DEFAULT NOW(),
  revoked_at    TIMESTAMPTZ,
  -- Fiche contact du confrère choisie à l'invitation (supabase/migrate_project_shares_contact.sql)
  confrere_contact_id TEXT REFERENCES contacts(id) ON DELETE SET NULL,
  CONSTRAINT project_shares_status_check CHECK (status IN ('active', 'revoked')),
  UNIQUE (project_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_project_shares_tenant_project ON project_shares(tenant_id, project_id);
CREATE INDEX IF NOT EXISTS idx_project_shares_user           ON project_shares(user_id, status);

CREATE TABLE IF NOT EXISTS project_share_grants (
  id            TEXT PRIMARY KEY,
  share_id      TEXT NOT NULL REFERENCES project_shares(id) ON DELETE CASCADE,
  tenant_id     UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  resource_kind TEXT NOT NULL,
  access        TEXT NOT NULL DEFAULT 'read',
  -- project_lots.id pour les droits par lot (CCTP, DPGF), supabase/migrate_project_share_lots_comments.sql.
  project_lot_id TEXT,
  -- Détail de l'atelier de chantier accordé (photos, présences, pénalités, coordonnées), supabase/migrate_project_share_detail.sql.
  detail        BOOLEAN NOT NULL DEFAULT FALSE,
  CONSTRAINT project_share_grants_access_check CHECK (access IN ('read', 'comment', 'write'))
);
CREATE INDEX IF NOT EXISTS idx_project_share_grants_share ON project_share_grants(share_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_project_share_grants_share_kind_lot
  ON project_share_grants (share_id, resource_kind, COALESCE(project_lot_id, ''));

CREATE TABLE IF NOT EXISTS project_share_comments (
  id             TEXT PRIMARY KEY,
  tenant_id      UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  project_id     TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  share_id       TEXT NOT NULL REFERENCES project_shares(id) ON DELETE CASCADE,
  parent_id      TEXT REFERENCES project_share_comments(id) ON DELETE CASCADE,
  author_id      TEXT NOT NULL,
  author_kind    TEXT NOT NULL,
  resource_kind  TEXT NOT NULL,
  project_lot_id TEXT NOT NULL,
  target_type    TEXT NOT NULL,
  target_id      TEXT NOT NULL,
  body           TEXT NOT NULL,
  created_at     TIMESTAMPTZ DEFAULT NOW(),
  resolved_at    TIMESTAMPTZ,
  resolved_by    TEXT,
  CONSTRAINT project_share_comments_author_kind_check CHECK (author_kind IN ('guest', 'cabinet')),
  CONSTRAINT project_share_comments_resource_check CHECK (resource_kind IN ('cctp', 'dpgf')),
  CONSTRAINT project_share_comments_target_check CHECK (target_type IN ('lot', 'chapitre', 'ligne')),
  CONSTRAINT project_share_comments_body_check CHECK (char_length(body) BETWEEN 1 AND 2000)
);
CREATE INDEX IF NOT EXISTS idx_project_share_comments_project ON project_share_comments(tenant_id, project_id);
CREATE INDEX IF NOT EXISTS idx_project_share_comments_share   ON project_share_comments(share_id);

-- Propositions de modification des textes du CCTP par un confrère, validées par le cabinet
-- (supabase/migrate_project_share_proposals.sql, server/routes/projectShareProposals.ts).
CREATE TABLE IF NOT EXISTS project_share_proposals (
  id             TEXT PRIMARY KEY,
  tenant_id      UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  project_id     TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  share_id       TEXT NOT NULL REFERENCES project_shares(id) ON DELETE CASCADE,
  author_id      TEXT NOT NULL,
  project_lot_id TEXT NOT NULL,
  target_type    TEXT NOT NULL,
  target_id      TEXT NOT NULL,
  field          TEXT NOT NULL,
  base_value     TEXT NOT NULL DEFAULT '',
  proposed_value TEXT NOT NULL DEFAULT '',
  status         TEXT NOT NULL DEFAULT 'pending',
  decided_by     TEXT,
  decided_at     TIMESTAMPTZ,
  decision_note  TEXT,
  created_at     TIMESTAMPTZ DEFAULT NOW(),
  CONSTRAINT project_share_proposals_status_check CHECK (status IN ('pending', 'applied', 'rejected', 'withdrawn', 'outdated')),
  CONSTRAINT project_share_proposals_target_check CHECK (target_type IN ('lot', 'chapitre', 'ligne')),
  CONSTRAINT project_share_proposals_field_check  CHECK (field IN ('cctpDescription', 'titre', 'designation', 'quantite', 'prixUnitaire', 'unite', 'metre')),
  CONSTRAINT project_share_proposals_size_check   CHECK (
    char_length(proposed_value) <= 20000 AND char_length(base_value) <= 20000
    AND (decision_note IS NULL OR char_length(decision_note) <= 1000)
  )
);
CREATE INDEX IF NOT EXISTS idx_project_share_proposals_project ON project_share_proposals(tenant_id, project_id);
CREATE INDEX IF NOT EXISTS idx_project_share_proposals_share   ON project_share_proposals(share_id, status);

CREATE TABLE IF NOT EXISTS custom_references (
  id                UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  tenant_id         UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  name              TEXT NOT NULL,
  client            TEXT,
  category          TEXT,
  end_date          DATE,
  surface           NUMERIC,
  budget            NUMERIC,
  status            TEXT DEFAULT 'Completed',
  description       TEXT,
  image_url         TEXT,
  location          TEXT,
  start_date        DATE,
  project_manager   TEXT,
  construction_cost NUMERIC,
  remuneration      NUMERIC,
  fee_rate          NUMERIC,
  progression       NUMERIC,
  custom_data       JSONB DEFAULT '{}'::jsonb,
  cotraitants       JSONB DEFAULT '[]'::jsonb,
  images            JSONB DEFAULT '[]'::jsonb,
  created_at        TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_custom_references_tenant_id ON custom_references(tenant_id);

-- ============================================================
-- 4. ROW LEVEL SECURITY
-- ============================================================

-- Activer RLS sur toutes les tables métier
ALTER TABLE tenants              ENABLE ROW LEVEL SECURITY;
ALTER TABLE profiles             ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_memberships   ENABLE ROW LEVEL SECURITY;
ALTER TABLE contacts             ENABLE ROW LEVEL SECURITY;
ALTER TABLE contact_categories   ENABLE ROW LEVEL SECURITY;
ALTER TABLE project_categories   ENABLE ROW LEVEL SECURITY;
ALTER TABLE projects             ENABLE ROW LEVEL SECURITY;
ALTER TABLE project_categories_junction ENABLE ROW LEVEL SECURITY;
ALTER TABLE team_members         ENABLE ROW LEVEL SECURITY;
ALTER TABLE project_team         ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenders              ENABLE ROW LEVEL SECURITY;
ALTER TABLE tender_specialties   ENABLE ROW LEVEL SECURITY;
ALTER TABLE tender_competitors        ENABLE ROW LEVEL SECURITY;
ALTER TABLE tender_evaluation_criteria ENABLE ROW LEVEL SECURITY;
ALTER TABLE tender_pieces             ENABLE ROW LEVEL SECURITY;
ALTER TABLE tender_references         ENABLE ROW LEVEL SECURITY;
ALTER TABLE tender_methodology_notes  ENABLE ROW LEVEL SECURITY;
ALTER TABLE tender_activity_notes     ENABLE ROW LEVEL SECURITY;
ALTER TABLE proposals            ENABLE ROW LEVEL SECURITY;
ALTER TABLE proposal_specialties ENABLE ROW LEVEL SECURITY;
ALTER TABLE proposal_feasibility_sections ENABLE ROW LEVEL SECURITY;
ALTER TABLE milestones           ENABLE ROW LEVEL SECURITY;
ALTER TABLE invoices             ENABLE ROW LEVEL SECURITY;
ALTER TABLE invoice_items        ENABLE ROW LEVEL SECURITY;
ALTER TABLE project_cotraitants  ENABLE ROW LEVEL SECURITY;
ALTER TABLE project_stakeholders ENABLE ROW LEVEL SECURITY;
ALTER TABLE project_lots         ENABLE ROW LEVEL SECURITY;
ALTER TABLE tasks                ENABLE ROW LEVEL SECURITY;
ALTER TABLE phone_calls          ENABLE ROW LEVEL SECURITY;
ALTER TABLE courriers            ENABLE ROW LEVEL SECURITY;
ALTER TABLE ordres_de_service    ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_reports         ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_report_notes    ENABLE ROW LEVEL SECURITY;
ALTER TABLE croquis              ENABLE ROW LEVEL SECURITY;
ALTER TABLE documents            ENABLE ROW LEVEL SECURITY;
ALTER TABLE document_versions    ENABLE ROW LEVEL SECURITY;
ALTER TABLE visas                ENABLE ROW LEVEL SECURITY;
ALTER TABLE receptions           ENABLE ROW LEVEL SECURITY;
ALTER TABLE plans                ENABLE ROW LEVEL SECURITY;
ALTER TABLE inspiration_boards   ENABLE ROW LEVEL SECURITY;
ALTER TABLE study_boards         ENABLE ROW LEVEL SECURITY;
ALTER TABLE inspiration_items    ENABLE ROW LEVEL SECURITY;
ALTER TABLE inspiration_board_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE reserves             ENABLE ROW LEVEL SECURITY;
ALTER TABLE dpgf_items           ENABLE ROW LEVEL SECURITY;
ALTER TABLE dpgf_versions        ENABLE ROW LEVEL SECURITY;
ALTER TABLE project_phase_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE situations           ENABLE ROW LEVEL SECURITY;
ALTER TABLE detail_situations    ENABLE ROW LEVEL SECURITY;
ALTER TABLE cctps                ENABLE ROW LEVEL SECURITY;
ALTER TABLE dpgfs                ENABLE ROW LEVEL SECURITY;
ALTER TABLE settings             ENABLE ROW LEVEL SECURITY;
ALTER TABLE lignes_ouvrages      ENABLE ROW LEVEL SECURITY;
ALTER TABLE articles_type        ENABLE ROW LEVEL SECURITY;
ALTER TABLE project_templates    ENABLE ROW LEVEL SECURITY;
ALTER TABLE act_data             ENABLE ROW LEVEL SECURITY;
ALTER TABLE join_requests        ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing_events       ENABLE ROW LEVEL SECURITY;
ALTER TABLE custom_references    ENABLE ROW LEVEL SECURITY;
ALTER TABLE project_members      ENABLE ROW LEVEL SECURITY;

-- Helper function : tenant_id du user connecté
-- SECURITY DEFINER est nécessaire : cette fonction est utilisée dans la
-- policy RLS "own_profile" sur `profiles` elle-même (id = auth.uid() OR
-- tenant_id = my_tenant_id()). Sans SECURITY DEFINER, sa requête interne
-- sur `profiles` redéclenche cette même policy, qui rappelle la fonction,
-- etc. — récursion infinie ("54001 stack depth limit exceeded"). Voir
-- migrate_fix_my_tenant_id_recursion.sql. auth.uid() reflète toujours le
-- JWT de l'appelant, donc aucune isolation multi-tenant n'est affaiblie.
CREATE OR REPLACE FUNCTION my_tenant_id()
RETURNS UUID LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(
    (SELECT tenant_id FROM profiles WHERE id = auth.uid()),
    (SELECT tenant_id FROM tenant_memberships WHERE user_id = auth.uid() AND is_default LIMIT 1),
    (SELECT tenant_id FROM tenant_memberships WHERE user_id = auth.uid() ORDER BY created_at LIMIT 1)
  )
$$;

-- L'ENSEMBLE des cabinets de la personne connectée. Les policies
-- "tenant_isolation" ci-dessous gardent volontairement `my_tenant_id()` : le
-- client ne requête aucune table directement (tout passe par l'API, qui
-- tranche le cabinet actif par requête — server/tenantContext.ts), et une
-- policy en `IN (...)` mélangerait au contraire les lignes des deux cabinets
-- dans une même vue. Cette fonction sert aux vérifications d'appartenance.
CREATE OR REPLACE FUNCTION my_tenant_ids()
RETURNS SETOF UUID LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT tenant_id FROM tenant_memberships WHERE user_id = auth.uid()
  UNION
  SELECT tenant_id FROM profiles WHERE id = auth.uid() AND tenant_id IS NOT NULL
$$;

-- Politique générique : chaque user ne voit que les données de son tenant
-- On applique la même logique à toutes les tables avec tenant_id

CREATE POLICY "tenant_isolation" ON contacts
  USING (tenant_id = my_tenant_id());
CREATE POLICY "tenant_isolation" ON contact_categories
  USING (tenant_id = my_tenant_id());
CREATE POLICY "tenant_isolation" ON project_categories
  USING (tenant_id = my_tenant_id());
CREATE POLICY "tenant_isolation" ON projects
  USING (tenant_id = my_tenant_id());
CREATE POLICY "tenant_isolation" ON team_members
  USING (tenant_id = my_tenant_id());
CREATE POLICY "tenant_isolation" ON tenders
  USING (tenant_id = my_tenant_id());
CREATE POLICY "tenant_isolation" ON tender_specialties
  USING (tenant_id = my_tenant_id());
CREATE POLICY "tenant_isolation" ON tender_competitors
  USING (tenant_id = my_tenant_id());
CREATE POLICY "tenant_isolation" ON tender_evaluation_criteria
  USING (tenant_id = my_tenant_id());
CREATE POLICY "tenant_isolation" ON tender_pieces
  USING (tenant_id = my_tenant_id());
CREATE POLICY "tenant_isolation" ON tender_references
  USING (tenant_id = my_tenant_id());
CREATE POLICY "tenant_isolation" ON tender_methodology_notes
  USING (tenant_id = my_tenant_id());
CREATE POLICY "tenant_isolation" ON tender_activity_notes
  USING (tenant_id = my_tenant_id());
CREATE POLICY "tenant_isolation" ON proposals
  USING (tenant_id = my_tenant_id());
CREATE POLICY "tenant_isolation" ON proposal_specialties
  USING (tenant_id = my_tenant_id());
CREATE POLICY "tenant_isolation" ON proposal_feasibility_sections
  USING (tenant_id = my_tenant_id());
CREATE POLICY "tenant_isolation" ON milestones
  USING (tenant_id = my_tenant_id());
CREATE POLICY "tenant_isolation" ON invoices
  USING (tenant_id = my_tenant_id());
CREATE POLICY "tenant_isolation" ON invoice_items
  USING (tenant_id = my_tenant_id());
CREATE POLICY "tenant_isolation" ON project_cotraitants
  USING (tenant_id = my_tenant_id());
CREATE POLICY "tenant_isolation" ON project_stakeholders
  USING (tenant_id = my_tenant_id());
CREATE POLICY "tenant_isolation" ON project_lots
  USING (tenant_id = my_tenant_id());
CREATE POLICY "tenant_isolation" ON tasks
  USING (tenant_id = my_tenant_id());
CREATE POLICY "tenant_isolation" ON phone_calls
  USING (tenant_id = my_tenant_id());
CREATE POLICY "tenant_isolation" ON courriers
  USING (tenant_id = my_tenant_id());
CREATE POLICY "tenant_isolation" ON ordres_de_service
  USING (tenant_id = my_tenant_id());
CREATE POLICY "tenant_isolation" ON site_reports
  USING (tenant_id = my_tenant_id());
CREATE POLICY "tenant_isolation" ON croquis
  USING (tenant_id = my_tenant_id());
CREATE POLICY "tenant_isolation" ON site_report_notes
  USING (tenant_id = my_tenant_id());
CREATE POLICY "tenant_isolation" ON documents
  USING (tenant_id = my_tenant_id());
CREATE POLICY "tenant_isolation" ON document_versions
  USING (tenant_id = my_tenant_id());
CREATE POLICY "tenant_isolation" ON visas
  USING (tenant_id = my_tenant_id());
CREATE POLICY "tenant_isolation" ON receptions
  USING (tenant_id = my_tenant_id());
CREATE POLICY "tenant_isolation" ON plans
  USING (tenant_id = my_tenant_id());
CREATE POLICY "tenant_isolation" ON inspiration_boards
  USING (tenant_id = my_tenant_id());
CREATE POLICY "tenant_isolation" ON study_boards
  USING (tenant_id = my_tenant_id());
CREATE POLICY "tenant_isolation" ON inspiration_items
  USING (tenant_id = my_tenant_id());
CREATE POLICY "tenant_isolation" ON inspiration_board_items
  USING (tenant_id = my_tenant_id());
CREATE POLICY "tenant_isolation" ON reserves
  USING (tenant_id = my_tenant_id());
CREATE POLICY "tenant_isolation" ON dpgf_items
  USING (tenant_id = my_tenant_id());
CREATE POLICY "tenant_isolation" ON dpgf_versions
  USING (tenant_id = my_tenant_id());
CREATE POLICY "tenant_isolation" ON project_phase_history
  USING (tenant_id = my_tenant_id());
CREATE POLICY "tenant_isolation" ON situations
  USING (tenant_id = my_tenant_id());
CREATE POLICY "tenant_isolation" ON detail_situations
  USING (tenant_id = my_tenant_id());
CREATE POLICY "tenant_isolation" ON cctps
  USING (tenant_id = my_tenant_id());
CREATE POLICY "tenant_isolation" ON dpgfs
  USING (tenant_id = my_tenant_id());
CREATE POLICY "tenant_isolation" ON settings
  USING (tenant_id = my_tenant_id());
CREATE POLICY "tenant_isolation" ON lignes_ouvrages
  USING (tenant_id = my_tenant_id());
CREATE POLICY "tenant_isolation" ON articles_type
  USING (tenant_id = my_tenant_id());
CREATE POLICY "tenant_isolation" ON project_templates
  USING (tenant_id = my_tenant_id());
CREATE POLICY "tenant_isolation" ON act_data
  USING (tenant_id = my_tenant_id());

-- Jonctions : visibles si le projet parent l'est
CREATE POLICY "tenant_isolation" ON project_categories_junction
  USING (project_id IN (SELECT id FROM projects WHERE tenant_id = my_tenant_id()));
CREATE POLICY "tenant_isolation" ON project_team
  USING (project_id IN (SELECT id FROM projects WHERE tenant_id = my_tenant_id()));

-- Profiles : chaque user voit son propre profil + ceux de son tenant
CREATE POLICY "own_profile" ON profiles
  USING (id = auth.uid() OR tenant_id = my_tenant_id());

-- Adhésions : les siennes, plus celles des personnes du cabinet courant
-- (c'est ce que la page Équipe affiche).
CREATE POLICY "own_memberships" ON tenant_memberships
  USING (user_id = auth.uid() OR tenant_id = my_tenant_id());

-- Tenants : visible par ses membres uniquement
CREATE POLICY "own_tenant" ON tenants
  USING (id = my_tenant_id());

-- Join requests : visible par le demandeur ou les membres du tenant visé
CREATE POLICY "tenant_isolation" ON join_requests
  USING (tenant_id = my_tenant_id() OR user_id = auth.uid());

CREATE POLICY "tenant_isolation" ON billing_events
  USING (tenant_id = my_tenant_id());
CREATE POLICY "tenant_isolation" ON custom_references
  USING (tenant_id = my_tenant_id());
-- Cast both sides: some databases still have project_members.tenant_id as
-- TEXT from the pre-schema.sql migration that created this table — see
-- migrate_add_missing_rls.sql.
CREATE POLICY "tenant_isolation" ON project_members
  USING (tenant_id::text = my_tenant_id()::text);

ALTER TABLE project_shares       ENABLE ROW LEVEL SECURITY;
ALTER TABLE project_share_grants ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON project_shares
  USING (tenant_id::text = my_tenant_id()::text);
CREATE POLICY "tenant_isolation" ON project_share_grants
  USING (tenant_id::text = my_tenant_id()::text);
ALTER TABLE project_share_comments ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON project_share_comments
  USING (tenant_id::text = my_tenant_id()::text);
ALTER TABLE project_share_proposals ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON project_share_proposals
  USING (tenant_id::text = my_tenant_id()::text);

-- Activity Feed tables
CREATE TABLE IF NOT EXISTS activities (
  id TEXT PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  user_id TEXT,
  user_name TEXT,
  action TEXT NOT NULL,
  target TEXT,
  target_id TEXT,
  target_type TEXT,
  category TEXT,
  likes_count INTEGER DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS feed_posts (
  id TEXT PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  user_id TEXT,
  user_name TEXT,
  content TEXT NOT NULL,
  likes_count INTEGER DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS feed_comments (
  id TEXT PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  post_id TEXT REFERENCES feed_posts(id) ON DELETE CASCADE,
  user_id TEXT,
  user_name TEXT,
  content TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS feed_likes (
  id TEXT PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  item_id TEXT NOT NULL,
  item_type TEXT NOT NULL,
  user_id TEXT
);

ALTER TABLE activities ENABLE ROW LEVEL SECURITY;
ALTER TABLE feed_posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE feed_comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE feed_likes ENABLE ROW LEVEL SECURITY;

CREATE POLICY "tenant_isolation" ON activities USING (tenant_id = my_tenant_id());
CREATE POLICY "tenant_isolation" ON feed_posts USING (tenant_id = my_tenant_id());
CREATE POLICY "tenant_isolation" ON feed_comments USING (tenant_id = my_tenant_id());
CREATE POLICY "tenant_isolation" ON feed_likes USING (tenant_id = my_tenant_id());

-- Document templates library (see migrate_add_document_templates.sql)
CREATE TABLE IF NOT EXISTS document_templates (
  id TEXT PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Autre',
  description TEXT,
  content TEXT NOT NULL,
  variables JSONB NOT NULL DEFAULT '[]',
  is_seeded BOOLEAN NOT NULL DEFAULT false,
  editable BOOLEAN NOT NULL DEFAULT true,
  is_default BOOLEAN NOT NULL DEFAULT false,
  source_template_id TEXT REFERENCES document_templates(id) ON DELETE SET NULL,
  created_by TEXT,
  created_at TEXT,
  updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_document_templates_tenant_category ON document_templates(tenant_id, category);
CREATE UNIQUE INDEX IF NOT EXISTS idx_document_templates_one_default_per_category
  ON document_templates(tenant_id, category) WHERE is_default = true;
ALTER TABLE document_templates ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON document_templates USING (tenant_id = my_tenant_id());

-- Modèles de mails transmis par l'application, personnalisables avec des
-- placeholders (see migrate_email_templates.sql). Un modèle par genre de mail
-- (`kind` : 'invoice', 'tender_solicitation', 'tender_relance'), pas de notion
-- de catégories multiples ni de modèle par défaut comme document_templates —
-- ici chaque genre EST le modèle. Éditable directement, sans dupliquer.
CREATE TABLE IF NOT EXISTS email_templates (
  id TEXT PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  kind TEXT NOT NULL,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT,
  updated_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_email_templates_tenant_kind ON email_templates(tenant_id, kind);
ALTER TABLE email_templates ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON email_templates USING (tenant_id = my_tenant_id());

-- Time tracking + leave management (see migrate_add_time_and_leave.sql)
CREATE TABLE IF NOT EXISTS time_entries (
  id TEXT PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  user_id TEXT NOT NULL,
  project_id TEXT,
  entry_date TEXT NOT NULL,
  start_time TEXT NOT NULL,
  end_time TEXT,
  description TEXT,
  source TEXT NOT NULL DEFAULT 'clock',
  phase TEXT,
  billable BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TEXT,
  updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_time_entries_tenant_project_phase ON time_entries(tenant_id, project_id, phase);
CREATE INDEX IF NOT EXISTS idx_time_entries_tenant_user_date ON time_entries(tenant_id, user_id, entry_date);
CREATE INDEX IF NOT EXISTS idx_time_entries_tenant_project ON time_entries(tenant_id, project_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_time_entries_one_open_per_user
  ON time_entries(tenant_id, user_id) WHERE end_time IS NULL;

CREATE TABLE IF NOT EXISTS leave_requests (
  id TEXT PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  user_id TEXT NOT NULL,
  leave_type TEXT NOT NULL CHECK (leave_type IN ('conges_payes','rtt','maladie','sans_solde','exceptionnel')),
  motif TEXT,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  business_days NUMERIC NOT NULL,
  reason TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','cancelled')),
  decided_by TEXT,
  decided_at TEXT,
  decision_note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_leave_requests_tenant_user ON leave_requests(tenant_id, user_id);
CREATE INDEX IF NOT EXISTS idx_leave_requests_tenant_status ON leave_requests(tenant_id, status);

CREATE TABLE IF NOT EXISTS leave_balances (
  id TEXT PRIMARY KEY,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  user_id TEXT NOT NULL,
  year INTEGER NOT NULL,
  leave_type TEXT NOT NULL CHECK (leave_type IN ('conges_payes','rtt')),
  allocated_days NUMERIC NOT NULL,
  created_at TEXT,
  updated_at TEXT,
  UNIQUE (tenant_id, user_id, year, leave_type)
);
CREATE INDEX IF NOT EXISTS idx_leave_balances_tenant_user_year ON leave_balances(tenant_id, user_id, year);

ALTER TABLE time_entries    ENABLE ROW LEVEL SECURITY;
ALTER TABLE leave_requests  ENABLE ROW LEVEL SECURITY;
ALTER TABLE leave_balances  ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON time_entries   USING (tenant_id = my_tenant_id());
CREATE POLICY "tenant_isolation" ON leave_requests USING (tenant_id = my_tenant_id());
CREATE POLICY "tenant_isolation" ON leave_balances USING (tenant_id = my_tenant_id());

ALTER TABLE settings ADD COLUMN IF NOT EXISTS default_leave_days_conges_payes NUMERIC DEFAULT 25;
ALTER TABLE settings ADD COLUMN IF NOT EXISTS default_leave_days_rtt NUMERIC DEFAULT 0;

-- ============================================================
-- STOCKAGE EXTERNE — l'espace de stockage du cabinet
-- (voir supabase/migrate_stockage_externe.sql)
-- ============================================================
-- Les documents et les plans peuvent être déposés sur le Google Drive, le
-- Dropbox, le Nextcloud ou le kDrive du cabinet plutôt que dans Supabase
-- Storage. Réglage du CABINET et non d'une personne : pas de user_id, et la
-- policy ne porte que sur tenant_id.

CREATE TABLE IF NOT EXISTS external_storage_connections (
  id            UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  tenant_id     UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  provider      TEXT NOT NULL,          -- 'google_drive' | 'dropbox' | 'webdav'
  webdav_flavor TEXT,                   -- 'nextcloud' | 'kdrive' (affichage seulement)
  display_name  TEXT,
  external_account_email TEXT,
  refresh_token TEXT, access_token TEXT, expires_at TIMESTAMPTZ, scopes TEXT,
  drive_id      TEXT,
  base_url      TEXT, username TEXT, password_encrypted TEXT,
  root_folder_path        TEXT NOT NULL DEFAULT 'ArchiOffice',
  root_folder_external_id TEXT,
  is_active     BOOLEAN NOT NULL DEFAULT true,
  status        TEXT NOT NULL DEFAULT 'ok',   -- 'ok' | 'needs_reauth' | 'error'
  last_error    TEXT, last_error_at TIMESTAMPTZ, last_used_at TIMESTAMPTZ,
  created_by    UUID,
  created_at    TIMESTAMPTZ DEFAULT NOW()
);
-- Un seul espace actif par cabinet, sans supprimer les connexions passées :
-- les références déjà écrites citent leur connexion par identifiant.
CREATE UNIQUE INDEX IF NOT EXISTS external_storage_connections_one_active_per_tenant_idx
  ON external_storage_connections(tenant_id) WHERE is_active = true;
CREATE INDEX IF NOT EXISTS idx_external_storage_connections_tenant
  ON external_storage_connections(tenant_id);

CREATE TABLE IF NOT EXISTS external_storage_folders (
  id            UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  tenant_id     UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  connection_id UUID REFERENCES external_storage_connections(id) ON DELETE CASCADE NOT NULL,
  folder_key    TEXT NOT NULL,
  external_id   TEXT NOT NULL,
  created_at       TIMESTAMPTZ DEFAULT NOW(),
  last_verified_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS external_storage_folders_connection_key_idx
  ON external_storage_folders(connection_id, folder_key);
CREATE INDEX IF NOT EXISTS idx_external_storage_folders_tenant
  ON external_storage_folders(tenant_id);

ALTER TABLE external_storage_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE external_storage_folders     ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON external_storage_connections USING (tenant_id = my_tenant_id());
CREATE POLICY "tenant_isolation" ON external_storage_folders     USING (tenant_id = my_tenant_id());

-- Colonne DÉRIVÉE de file_url, jamais la source de vérité de la résolution :
-- elle n'existe que pour les filtres SQL du quota (server.ts) et de la jauge
-- d'abonnement (server/routes/billing.ts), qui ne peuvent pas analyser une URI.
ALTER TABLE documents         ADD COLUMN IF NOT EXISTS storage_backend TEXT NOT NULL DEFAULT 'supabase';
ALTER TABLE document_versions ADD COLUMN IF NOT EXISTS storage_backend TEXT NOT NULL DEFAULT 'supabase';
ALTER TABLE plans             ADD COLUMN IF NOT EXISTS storage_backend TEXT NOT NULL DEFAULT 'supabase';
CREATE INDEX IF NOT EXISTS idx_document_versions_tenant_backend
  ON document_versions(tenant_id, storage_backend);

-- ── Réserves : commentaire, photos et projets ouverts récemment ──────────────
-- Voir supabase/migrate_reserves_photos_recent_views.sql.
-- (`gpa_reserves`, créée par migrate_add_manager_dashboard.sql, reçoit la même
-- colonne dans la migration elle-même.)
ALTER TABLE reserves ADD COLUMN IF NOT EXISTS description TEXT;

CREATE TABLE IF NOT EXISTS reserve_photos (
  id           TEXT PRIMARY KEY,
  tenant_id    UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  reserve_id   TEXT NOT NULL,
  reserve_kind TEXT NOT NULL DEFAULT 'opr' CHECK (reserve_kind IN ('opr', 'gpa')),
  file_url     TEXT NOT NULL,
  caption      TEXT,
  uploaded_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- Miniature d'affichage de 480 px (migrate_reserve_photos_thumb.sql) ; NULL = on affiche file_url.
ALTER TABLE reserve_photos ADD COLUMN IF NOT EXISTS thumb_url TEXT;
CREATE INDEX IF NOT EXISTS idx_reserve_photos_reserve ON reserve_photos(tenant_id, reserve_kind, reserve_id);

CREATE TABLE IF NOT EXISTS project_recent_views (
  id         TEXT PRIMARY KEY,
  tenant_id  UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  user_id    UUID NOT NULL,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE NOT NULL,
  opened_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, project_id)
);
CREATE INDEX IF NOT EXISTS idx_project_recent_views_user ON project_recent_views(tenant_id, user_id);

ALTER TABLE reserve_photos       ENABLE ROW LEVEL SECURITY;
ALTER TABLE project_recent_views ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON reserve_photos       USING (tenant_id = my_tenant_id());
CREATE POLICY "tenant_isolation" ON project_recent_views USING (tenant_id = my_tenant_id());

-- Sauvegardes par cabinet (superadmin uniquement) — supabase/migrate_tenant_backups.sql.
-- Pas de FK vers tenants : une sauvegarde survit à la suppression du cabinet.
CREATE TABLE IF NOT EXISTS tenant_backups (
  id            UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  tenant_id     UUID NOT NULL,
  tenant_name   TEXT,
  trigger       TEXT NOT NULL CHECK (trigger IN ('nightly', 'suspension', 'closure_request', 'manual')),
  status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'complete', 'failed')),
  data_path     TEXT,
  row_counts    JSONB,
  file_count    INTEGER NOT NULL DEFAULT 0,
  data_bytes    BIGINT NOT NULL DEFAULT 0,
  error         TEXT,
  created_by    UUID,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at  TIMESTAMPTZ,
  expires_at    TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_tenant_backups_tenant ON tenant_backups (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_tenant_backups_expiry ON tenant_backups (expires_at) WHERE expires_at IS NOT NULL;
CREATE TABLE IF NOT EXISTS tenant_backup_files (
  tenant_id     UUID NOT NULL,
  bucket        TEXT NOT NULL,
  path          TEXT NOT NULL,
  size_bytes    BIGINT NOT NULL DEFAULT 0,
  backed_up_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, bucket, path)
);
CREATE INDEX IF NOT EXISTS idx_tenant_backup_files_seen ON tenant_backup_files (tenant_id, last_seen_at);
ALTER TABLE tenant_backups ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_backup_files ENABLE ROW LEVEL SECURITY;

-- ============================================================
-- MIGRATION : espace public de dépôt des offres (module ACT)
-- À exécuter dans le SQL Editor Supabase
-- ============================================================
--
-- Une entreprise consultée reçoit un lien personnel (sans compte) et remet son
-- offre par saisie en ligne, bordereau chiffré ou fichiers (PDF, Word, Excel,
-- ODS, ODT). Fonction réservée au plan Enterprise et aux marchés privés ; les
-- fichiers partent TOUJOURS sur l'espace de stockage externe du cabinet
-- (Google Drive, Dropbox, Nextcloud, kDrive), jamais dans Supabase Storage.
--
-- Trois tables, toutes hors SYNC_TABLES (rien à propager vers un poste local) :
--   - consultation_depot_settings : réglages d'une consultation (date limite,
--     plis scellés, consignes, pièces publiées sur le portail) ;
--   - consultation_depot_invites  : un lien par entreprise ; seul le HACHÉ du
--     jeton est stocké ;
--   - consultation_depots         : zone d'attente des remises. Un dépôt
--     n'écrase JAMAIS l'offre : l'architecte l'intègre explicitement.

-- ------------------------------------------------------------
-- 1. Réglages d'une consultation
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS consultation_depot_settings (
  id          UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  tenant_id   UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  project_id  TEXT REFERENCES projects(id) ON DELETE CASCADE NOT NULL,
  -- Date limite de remise. Un dépôt reçu après n'est PAS refusé : il est
  -- signalé « hors délai » (hors_delai sur consultation_depots).
  deadline_at TIMESTAMPTZ,
  -- Plis scellés : tant que deadline_at n'est pas atteinte, le cabinet voit
  -- qu'un dépôt existe mais ne peut ni l'ouvrir ni le lire.
  sealed      BOOLEAN NOT NULL DEFAULT false,
  instructions TEXT,
  -- Documents de l'affaire (table documents) proposés au téléchargement sur le
  -- portail. Le DCE de la consultation ne porte que des intitulés : seule une
  -- publication explicite expose un fichier.
  published_document_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at  TIMESTAMPTZ DEFAULT NOW(),
  updated_at  TIMESTAMPTZ DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS consultation_depot_settings_project_idx
  ON consultation_depot_settings(project_id);
CREATE INDEX IF NOT EXISTS idx_consultation_depot_settings_tenant
  ON consultation_depot_settings(tenant_id);

ALTER TABLE consultation_depot_settings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON consultation_depot_settings;
CREATE POLICY tenant_isolation ON consultation_depot_settings
  USING (tenant_id = my_tenant_id());

-- ------------------------------------------------------------
-- 2. Invitations : un lien par entreprise consultée
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS consultation_depot_invites (
  id            UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  tenant_id     UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  project_id    TEXT REFERENCES projects(id) ON DELETE CASCADE NOT NULL,
  -- Identifiant de l'entreprise DANS consultation.entreprises (jsonb) : pas de
  -- clé étrangère possible, c'est une valeur du document.
  entreprise_id TEXT NOT NULL,
  entreprise_nom TEXT NOT NULL,
  contact_id    TEXT REFERENCES contacts(id) ON DELETE SET NULL,
  email         TEXT,
  lots_ids      JSONB NOT NULL DEFAULT '[]'::jsonb,
  -- SHA-256 (hex) du jeton : un vol de base ne donne aucun lien utilisable.
  token_hash    TEXT NOT NULL,
  expires_at    TIMESTAMPTZ NOT NULL,
  revoked_at    TIMESTAMPTZ,
  last_opened_at TIMESTAMPTZ,
  -- Présence à la visite de site confirmée par l'entreprise depuis sa page (jamais écrite dans la consultation).
  visite_confirmee_le TIMESTAMPTZ,
  created_by    UUID,
  created_at    TIMESTAMPTZ DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS consultation_depot_invites_token_idx
  ON consultation_depot_invites(token_hash);
CREATE INDEX IF NOT EXISTS idx_consultation_depot_invites_project
  ON consultation_depot_invites(tenant_id, project_id);

ALTER TABLE consultation_depot_invites ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON consultation_depot_invites;
CREATE POLICY tenant_isolation ON consultation_depot_invites
  USING (tenant_id = my_tenant_id());

-- ------------------------------------------------------------
-- 3. Dépôts : la zone d'attente
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS consultation_depots (
  id            UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  tenant_id     UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  project_id    TEXT REFERENCES projects(id) ON DELETE CASCADE NOT NULL,
  invite_id     UUID REFERENCES consultation_depot_invites(id) ON DELETE CASCADE NOT NULL,
  entreprise_id TEXT NOT NULL,
  entreprise_nom TEXT NOT NULL,
  -- Lot visé (project_lots.id) ; NULL = remise générale (tous lots).
  lot_id        TEXT,
  -- 'fichier' | 'bordereau' | 'acte' | 'saisie'
  kind          TEXT NOT NULL,
  version       INTEGER NOT NULL DEFAULT 1,
  -- Référence archioffice+external://... ; NULL pour une saisie en ligne.
  file_url      TEXT,
  file_name     TEXT,
  mime_type     TEXT,
  size_bytes    BIGINT,
  -- Empreinte SHA-256 des octets reçus : valeur probatoire de l'accusé.
  sha256        TEXT,
  -- Contenu d'une saisie en ligne (montants, options, délai, observations).
  payload       JSONB,
  note          TEXT,
  -- 'recu' | 'integre' | 'rejete' | 'retire'
  status        TEXT NOT NULL DEFAULT 'recu',
  hors_delai    BOOLEAN NOT NULL DEFAULT false,
  received_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reviewed_at   TIMESTAMPTZ,
  reviewed_by   UUID
);
CREATE INDEX IF NOT EXISTS idx_consultation_depots_project
  ON consultation_depots(tenant_id, project_id, received_at DESC);
CREATE INDEX IF NOT EXISTS idx_consultation_depots_invite
  ON consultation_depots(invite_id);

ALTER TABLE consultation_depots ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON consultation_depots;
CREATE POLICY tenant_isolation ON consultation_depots
  USING (tenant_id = my_tenant_id());

-- ------------------------------------------------------------
-- 4. Questions des entreprises (boîte de réception ; la réponse vit dans consultation.questions)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS consultation_depot_questions (
  id            UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  tenant_id     UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  project_id    TEXT REFERENCES projects(id) ON DELETE CASCADE NOT NULL,
  invite_id     UUID REFERENCES consultation_depot_invites(id) ON DELETE CASCADE NOT NULL,
  entreprise_id TEXT NOT NULL,
  entreprise_nom TEXT NOT NULL,
  -- Lot visé (project_lots.id) ; NULL = question générale.
  lot_id        TEXT,
  objet         TEXT,
  question      TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_consultation_depot_questions_project
  ON consultation_depot_questions(tenant_id, project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_consultation_depot_questions_invite
  ON consultation_depot_questions(invite_id);

ALTER TABLE consultation_depot_questions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON consultation_depot_questions;
CREATE POLICY tenant_isolation ON consultation_depot_questions
  USING (tenant_id = my_tenant_id());

-- ------------------------------------------------------------
-- 5. Accusés de réception des additifs au DCE (posés par l'entreprise depuis le lien de son mail)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS consultation_additif_accuses (
  id            UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  tenant_id     UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  project_id    TEXT REFERENCES projects(id) ON DELETE CASCADE NOT NULL,
  -- Identifiants DANS consultation (jsonb) : consultation.dce_revisions[].id et consultation.entreprises[].id.
  revision_id   TEXT NOT NULL,
  entreprise_id TEXT NOT NULL,
  entreprise_nom TEXT NOT NULL,
  accuse_le     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- Une entreprise n'accuse réception d'un additif qu'une fois : le premier accusé fait foi.
CREATE UNIQUE INDEX IF NOT EXISTS consultation_additif_accuses_uniq
  ON consultation_additif_accuses(project_id, revision_id, entreprise_id);
CREATE INDEX IF NOT EXISTS idx_consultation_additif_accuses_project
  ON consultation_additif_accuses(tenant_id, project_id);

ALTER TABLE consultation_additif_accuses ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON consultation_additif_accuses;
CREATE POLICY tenant_isolation ON consultation_additif_accuses
  USING (tenant_id = my_tenant_id());

-- ============================================================
-- Fiches de référence (dossier de références)
-- ============================================================
-- Fiches de référence : métadonnées propres au dossier de références pour les
-- candidatures (ville, département, labels, maître d'œuvre, mission, phase,
-- montant, images retenues). Une ligne par affaire OU par référence saisie à la
-- main. Aucun de ces champs n'existait sur `projects` / `custom_references`.
--
-- `images` : [{ id, document_id, is_primary }]. Les images sont des documents
-- ordinaires (table `documents`, bucket privé) ; la fiche n'en garde que la
-- référence et l'ordre. Une valeur NULL / vide reste « NC » à l'export.

CREATE TABLE IF NOT EXISTS reference_sheets (
  id                   TEXT PRIMARY KEY,
  tenant_id            UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  project_id           TEXT REFERENCES projects(id) ON DELETE CASCADE,
  custom_reference_id  UUID REFERENCES custom_references(id) ON DELETE CASCADE,
  nature               TEXT,
  city                 TEXT,
  department           TEXT,
  labels               TEXT,
  maitre_oeuvre        TEXT,
  mission              TEXT,
  phase                TEXT,
  amount_text          TEXT,
  images               JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK ((project_id IS NOT NULL) <> (custom_reference_id IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_reference_sheets_project
  ON reference_sheets(tenant_id, project_id) WHERE project_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_reference_sheets_custom
  ON reference_sheets(tenant_id, custom_reference_id) WHERE custom_reference_id IS NOT NULL;

ALTER TABLE reference_sheets ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "tenant_isolation" ON reference_sheets;
CREATE POLICY "tenant_isolation" ON reference_sheets
  USING (tenant_id = my_tenant_id());

-- Panneaux d'affichage (supabase/migrate_panneaux.sql)
CREATE TABLE IF NOT EXISTS project_site_panels (
  id          TEXT PRIMARY KEY,
  tenant_id   UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  project_id  TEXT REFERENCES projects(id) ON DELETE CASCADE NOT NULL,
  settings    JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_project_site_panels_project
  ON project_site_panels(tenant_id, project_id);
ALTER TABLE project_site_panels ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "tenant_isolation" ON project_site_panels;
CREATE POLICY "tenant_isolation" ON project_site_panels
  USING (tenant_id = my_tenant_id());
-- Les colonnes de mentions de `permits` sont ajoutées par migrate_panneaux.sql (la table permits est créée par une migration).

-- ============================================================
-- MIGRATION : atelier DOE (onglet AOR)
-- Sollicitation des entreprises, relances automatiques, analyse et visa des
-- dossiers des ouvrages exécutés, archive transmise au maître d'ouvrage.
-- ============================================================
--
-- Les fichiers reçus restent des lignes de `documents` (doc_type = 'DOE'), donc
-- soumis au même stockage (Supabase ou espace externe du cabinet), au même
-- quota et à la même corbeille que le reste de la GED. Trois tables nouvelles,
-- toutes hors SYNC_TABLES, et quatre colonnes sur `documents` :
--   - doe_settings : réglages d'une opération (date limite, consignes, pièces
--     exigées, relances automatiques) ;
--   - doe_requests : un lien personnel par entreprise (seul le HACHÉ du jeton
--     est stocké) et le suivi des relances envoyées ;
--   - doe_visas    : les visas émis, avec le détail des pièces au moment du
--     visa ; le PDF du visa est lui-même un document de l'affaire.

-- ------------------------------------------------------------
-- 1. Colonnes de classement sur documents
-- ------------------------------------------------------------
-- Pièce attendue à laquelle répond le document (plans_execution, notices,
-- fiches_techniques, pv_essais, attestations, garanties, autre) ; NULL = non
-- classé.
ALTER TABLE documents ADD COLUMN IF NOT EXISTS doe_piece TEXT;
-- Lot visé (project_lots.id) ; NULL = tous les lots de l'entreprise.
ALTER TABLE documents ADD COLUMN IF NOT EXISTS doe_lot_id TEXT;
-- Demande (doe_requests.id) par laquelle le document est arrivé, NULL si le
-- cabinet l'a déposé lui-même.
ALTER TABLE documents ADD COLUMN IF NOT EXISTS doe_request_id TEXT;
-- 'entreprise' (portail public) ou 'cabinet'.
ALTER TABLE documents ADD COLUMN IF NOT EXISTS doe_source TEXT;
CREATE INDEX IF NOT EXISTS idx_documents_doe
  ON documents(tenant_id, project_id) WHERE doc_type = 'DOE';

-- ------------------------------------------------------------
-- 2. Réglages d'une opération
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS doe_settings (
  id          UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  tenant_id   UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  project_id  TEXT REFERENCES projects(id) ON DELETE CASCADE NOT NULL,
  -- Date de remise souhaitée. Un dépôt plus tardif n'est jamais refusé.
  deadline_at TIMESTAMPTZ,
  instructions TEXT,
  -- Pièces exigées pour qu'un dossier soit complet ; NULL = pièces par défaut.
  required_pieces JSONB,
  reminder_enabled BOOLEAN NOT NULL DEFAULT true,
  reminder_interval_days INTEGER NOT NULL DEFAULT 7,
  reminder_max INTEGER NOT NULL DEFAULT 4,
  created_at  TIMESTAMPTZ DEFAULT NOW(),
  updated_at  TIMESTAMPTZ DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS doe_settings_project_idx ON doe_settings(project_id);
CREATE INDEX IF NOT EXISTS idx_doe_settings_tenant ON doe_settings(tenant_id);

ALTER TABLE doe_settings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON doe_settings;
CREATE POLICY tenant_isolation ON doe_settings USING (tenant_id = my_tenant_id());

-- ------------------------------------------------------------
-- 3. Demandes : un lien par entreprise
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS doe_requests (
  id            UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  tenant_id     UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  project_id    TEXT REFERENCES projects(id) ON DELETE CASCADE NOT NULL,
  -- Même convention que documents.contact_id : l'identifiant du contact, à
  -- défaut le nom, tel que le porte le lot (project_lots.contact_id/name).
  entreprise_key TEXT NOT NULL,
  entreprise_nom TEXT NOT NULL,
  contact_id    TEXT REFERENCES contacts(id) ON DELETE SET NULL,
  email         TEXT,
  lots_ids      JSONB NOT NULL DEFAULT '[]'::jsonb,
  -- SHA-256 (hex) du jeton : un vol de base ne donne aucun lien utilisable.
  token_hash    TEXT NOT NULL,
  expires_at    TIMESTAMPTZ NOT NULL,
  revoked_at    TIMESTAMPTZ,
  last_opened_at TIMESTAMPTZ,
  -- Première sollicitation envoyée par e-mail ; NULL tant que le lien n'a pas
  -- été envoyé (il peut avoir été copié à la main).
  sent_at       TIMESTAMPTZ,
  last_reminder_at TIMESTAMPTZ,
  reminder_count INTEGER NOT NULL DEFAULT 0,
  created_by    UUID,
  created_at    TIMESTAMPTZ DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS doe_requests_token_idx ON doe_requests(token_hash);
-- Une seule demande active par entreprise et par opération.
CREATE UNIQUE INDEX IF NOT EXISTS doe_requests_active_idx
  ON doe_requests(tenant_id, project_id, entreprise_key) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_doe_requests_project ON doe_requests(tenant_id, project_id);

ALTER TABLE doe_requests ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON doe_requests;
CREATE POLICY tenant_isolation ON doe_requests USING (tenant_id = my_tenant_id());

-- ------------------------------------------------------------
-- 4. Visas
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS doe_visas (
  id            UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  tenant_id     UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  project_id    TEXT REFERENCES projects(id) ON DELETE CASCADE NOT NULL,
  entreprise_key TEXT NOT NULL,
  entreprise_nom TEXT NOT NULL,
  -- DOE-AAAA-NNN, séquence atomique next_document_number('doe_visa').
  numero        TEXT NOT NULL,
  -- 'favorable' | 'avec_observations' | 'defavorable'
  avis          TEXT NOT NULL,
  observations  TEXT,
  -- Photographie du dossier au moment du visa : pièces, documents et avis.
  pieces        JSONB NOT NULL DEFAULT '[]'::jsonb,
  issued_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  issued_by     UUID,
  issued_by_name TEXT,
  -- PDF du visa, enregistré comme document de l'affaire.
  document_id   TEXT,
  sent_at       TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS doe_visas_numero_idx ON doe_visas(tenant_id, numero);
CREATE INDEX IF NOT EXISTS idx_doe_visas_project ON doe_visas(tenant_id, project_id, issued_at DESC);

ALTER TABLE doe_visas ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON doe_visas;
CREATE POLICY tenant_isolation ON doe_visas USING (tenant_id = my_tenant_id());

-- Proposition follow-up and signature providers
-- Additive, replayable. Existing Sent proposals have no invented send date.
ALTER TABLE proposals ADD COLUMN IF NOT EXISTS sent_at TIMESTAMPTZ;
ALTER TABLE proposals ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;
ALTER TABLE proposals ADD COLUMN IF NOT EXISTS archive_reason TEXT;
ALTER TABLE proposals ADD COLUMN IF NOT EXISTS last_response_at TIMESTAMPTZ;
ALTER TABLE proposals ADD COLUMN IF NOT EXISTS last_reminder_at TIMESTAMPTZ;
ALTER TABLE proposals ADD COLUMN IF NOT EXISTS next_follow_up_at TIMESTAMPTZ;
ALTER TABLE proposals ADD COLUMN IF NOT EXISTS reminder_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE proposals ADD COLUMN IF NOT EXISTS signature_provider TEXT;
ALTER TABLE proposals ADD COLUMN IF NOT EXISTS signature_request_id TEXT;
ALTER TABLE proposals ADD COLUMN IF NOT EXISTS signature_status TEXT;
ALTER TABLE proposals ADD COLUMN IF NOT EXISTS signature_recipient_email TEXT;
ALTER TABLE proposals ADD COLUMN IF NOT EXISTS signature_recipient_name TEXT;
ALTER TABLE proposals ADD COLUMN IF NOT EXISTS signature_sent_at TIMESTAMPTZ;
ALTER TABLE proposals ADD COLUMN IF NOT EXISTS signature_completed_at TIMESTAMPTZ;
ALTER TABLE proposals ADD COLUMN IF NOT EXISTS signature_provider_region TEXT;
ALTER TABLE settings ADD COLUMN IF NOT EXISTS signature_provider TEXT;
ALTER TABLE settings ADD COLUMN IF NOT EXISTS zoho_sign_refresh_token TEXT;
ALTER TABLE settings ADD COLUMN IF NOT EXISTS docuseal_api_key TEXT;
ALTER TABLE settings ADD COLUMN IF NOT EXISTS docuseal_region TEXT NOT NULL DEFAULT 'eu';
ALTER TABLE settings ADD COLUMN IF NOT EXISTS firma_workspace_id TEXT;
ALTER TABLE settings ADD COLUMN IF NOT EXISTS firma_workspace_api_key TEXT;
ALTER TABLE settings ADD COLUMN IF NOT EXISTS firma_workspace_state TEXT;
CREATE INDEX IF NOT EXISTS proposals_follow_up_due_idx ON proposals (tenant_id, next_follow_up_at)
  WHERE status = 'Sent' AND archived_at IS NULL AND last_response_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS proposals_signature_request_idx ON proposals (tenant_id, signature_provider, signature_request_id)
  WHERE signature_request_id IS NOT NULL;

-- Rappel téléphonique d'une proposition sans réponse après un mois (supabase/migrate_proposal_callback.sql)
ALTER TABLE proposals ADD COLUMN IF NOT EXISTS callback_call_id TEXT;
ALTER TABLE proposals ADD COLUMN IF NOT EXISTS callback_created_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS proposals_callback_due_idx ON proposals (tenant_id, sent_at)
  WHERE status = 'Sent' AND archived_at IS NULL AND callback_call_id IS NULL;

-- Affaire créée à l'acceptation d'une proposition : informations reprises et lien d'origine
-- (supabase/migrate_project_from_proposal.sql)
ALTER TABLE projects ADD COLUMN IF NOT EXISTS source_proposal_id TEXT;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS operation_nature TEXT;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS surface_existante TEXT;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS surface_rehabilitee TEXT;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS is_erp BOOLEAN;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS parcelles_selection TEXT;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS illustrations TEXT;
CREATE INDEX IF NOT EXISTS idx_projects_source_proposal ON projects(tenant_id, source_proposal_id)
  WHERE source_proposal_id IS NOT NULL;

-- ============================================================
-- Quantités à confirmer : réponses des entreprises depuis la page de dépôt (ACT)
-- ============================================================
-- Après le message « quantités à confirmer », l'entreprise répond poste par poste depuis son lien
-- personnel : elle reprend la quantité du dossier, maintient la sienne ou en propose une autre.
-- La réponse arrive ici et ne modifie JAMAIS l'offre : l'architecte l'applique depuis l'ACT.
-- Une seule réponse courante par poste et par entreprise (la dernière remplace la précédente).
-- Ajouts seulement, rien n'est modifié.

CREATE TABLE IF NOT EXISTS consultation_quantites_reponses (
  id            UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  tenant_id     UUID REFERENCES tenants(id) ON DELETE CASCADE NOT NULL,
  project_id    TEXT REFERENCES projects(id) ON DELETE CASCADE NOT NULL,
  invite_id     UUID REFERENCES consultation_depot_invites(id) ON DELETE CASCADE NOT NULL,
  entreprise_id TEXT NOT NULL,
  entreprise_nom TEXT NOT NULL,
  -- Article du bordereau (Ligne.id) concerné.
  ligne_id      TEXT NOT NULL,
  choix         TEXT NOT NULL CHECK (choix IN ('moe', 'maintenue', 'autre')),
  -- Renseignée seulement pour le choix « autre ».
  quantite      NUMERIC,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (invite_id, ligne_id)
);
CREATE INDEX IF NOT EXISTS idx_consultation_quantites_reponses_project
  ON consultation_quantites_reponses(tenant_id, project_id);

ALTER TABLE consultation_quantites_reponses ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON consultation_quantites_reponses;
CREATE POLICY tenant_isolation ON consultation_quantites_reponses
  USING (tenant_id = my_tenant_id());

-- ============================================================
-- MIGRATION : suivi des VISA (remplace le tableau Excel « Suivi VISA »)
-- ============================================================
--
-- Une fiche VISA par envoi d'une entreprise pour un lot ; chaque fiche porte
-- plusieurs documents (lignes), chacun avec son indice, son état de visa et un
-- fichier facultatif. Un nouvel indice d'un document est une NOUVELLE ligne :
-- l'historique est conservé, le récapitulatif montre le dernier indice.
--
--   - visas            : complétée (entreprise, numéro d'envoi, dates). Aucune
--                        colonne n'est supprimée ni renommée : les fiches
--                        existantes restent valides telles quelles ;
--   - visa_documents   : les lignes de documents d'une fiche ;
--   - visa_a_fournir   : les documents encore attendus d'un lot.
--
-- À ne pas confondre avec doe_visas (avis du DOE, autre mécanisme).

-- ------------------------------------------------------------
-- 1. visas : colonnes de suivi
-- ------------------------------------------------------------
ALTER TABLE visas ADD COLUMN IF NOT EXISTS entreprise_nom   TEXT;
-- Même convention que doe_visas.entreprise_key : l'identifiant du contact, à
-- défaut le nom normalisé. Fige l'entreprise de la fiche (instantané).
ALTER TABLE visas ADD COLUMN IF NOT EXISTS entreprise_key   TEXT;
ALTER TABLE visas ADD COLUMN IF NOT EXISTS contact_id       TEXT;
-- 1, 2, 3... par affaire, lot et entreprise. NULL pour une fiche d'avant.
ALTER TABLE visas ADD COLUMN IF NOT EXISTS numero_envoi     INTEGER;
ALTER TABLE visas ADD COLUMN IF NOT EXISTS date_reception   DATE;
ALTER TABLE visas ADD COLUMN IF NOT EXISTS date_visa        DATE;
-- Empreinte d'une fiche issue de l'import Excel : un second import ne la
-- recrée pas.
ALTER TABLE visas ADD COLUMN IF NOT EXISTS import_key       TEXT;

-- Cible des clés étrangères composites (une ligne ne peut pas pointer vers la
-- fiche d'un autre cabinet), comme project_lots_id_tenant_id_key.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'visas_id_tenant_id_key') THEN
    ALTER TABLE visas ADD CONSTRAINT visas_id_tenant_id_key UNIQUE (id, tenant_id);
  END IF;
END $$;

-- Le lot d'une fiche appartient au même cabinet. NOT VALID : appliquée aux
-- écritures à venir sans relire (ni modifier) l'existant. Un lot supprimé
-- détache la fiche (lot_id seul), il ne l'emporte pas.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'visas_lot_tenant_fkey') THEN
    ALTER TABLE visas ADD CONSTRAINT visas_lot_tenant_fkey
      FOREIGN KEY (lot_id, tenant_id) REFERENCES project_lots(id, tenant_id)
      ON DELETE SET NULL (lot_id) DEFERRABLE NOT VALID;
  END IF;
END $$;

-- Un seul numéro d'envoi par affaire, lot et entreprise. Réserve le numéro par
-- l'insertion de la ligne (nouvel essai sur 23505 côté serveur).
CREATE UNIQUE INDEX IF NOT EXISTS visas_envoi_idx
  ON visas(tenant_id, project_id, COALESCE(lot_id, ''), COALESCE(entreprise_key, ''), numero_envoi)
  WHERE numero_envoi IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS visas_import_key_idx
  ON visas(tenant_id, project_id, import_key) WHERE import_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_visas_lot ON visas(tenant_id, project_id, lot_id);

-- La politique « Authenticated full access » (USING true) annulait
-- tenant_isolation : tout compte connecté lisait et écrivait les visas de tous
-- les cabinets par l'API Supabase directe. Le serveur (service_role) n'en
-- dépend pas.
DROP POLICY IF EXISTS "Authenticated full access" ON visas;

-- ------------------------------------------------------------
-- 2. visa_documents : les documents d'une fiche
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS visa_documents (
  id             UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  tenant_id      UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  project_id     TEXT NOT NULL,
  visa_id        TEXT NOT NULL,
  -- 'dossier_technique' | 'plan' | 'autre'
  type           TEXT NOT NULL DEFAULT 'dossier_technique'
                 CHECK (type IN ('dossier_technique', 'plan', 'autre')),
  designation    TEXT NOT NULL,
  -- Émetteur ou fabricant.
  emetteur       TEXT,
  indice         TEXT,
  date_document  DATE,
  date_reception DATE,
  nb_exemplaires INTEGER CHECK (nb_exemplaires IS NULL OR nb_exemplaires >= 0),
  -- en_attente | V (visé sans observation) | VO (visé avec observation)
  -- | R (refusé) | SO (sans objet)
  etat           TEXT NOT NULL DEFAULT 'en_attente'
                 CHECK (etat IN ('en_attente', 'V', 'VO', 'R', 'SO')),
  observations   TEXT,
  -- Fichier joint (ligne de documents, resource_type = 'visa_documents').
  document_id    TEXT REFERENCES documents(id) ON DELETE SET NULL,
  -- Identifie la SUITE d'indices d'un même document (lot, entreprise, type,
  -- désignation, émetteur normalisés) : un nouvel indice = même suite_key.
  suite_key      TEXT NOT NULL,
  position       INTEGER NOT NULL DEFAULT 0,
  import_key     TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (visa_id, tenant_id) REFERENCES visas(id, tenant_id) ON DELETE CASCADE,
  FOREIGN KEY (project_id, tenant_id) REFERENCES projects(id, tenant_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_visa_documents_visa    ON visa_documents(tenant_id, visa_id, position);
CREATE INDEX IF NOT EXISTS idx_visa_documents_project ON visa_documents(tenant_id, project_id);
CREATE INDEX IF NOT EXISTS idx_visa_documents_suite   ON visa_documents(tenant_id, project_id, suite_key);
CREATE UNIQUE INDEX IF NOT EXISTS visa_documents_import_key_idx
  ON visa_documents(tenant_id, project_id, import_key) WHERE import_key IS NOT NULL;

DROP TRIGGER IF EXISTS trg_touch_updated_at ON visa_documents;
CREATE TRIGGER trg_touch_updated_at BEFORE UPDATE ON visa_documents
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

ALTER TABLE visa_documents ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON visa_documents;
CREATE POLICY tenant_isolation ON visa_documents USING (tenant_id = my_tenant_id());

-- ------------------------------------------------------------
-- 3. visa_a_fournir : documents attendus d'un lot
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS visa_a_fournir (
  id              UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  tenant_id       UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  project_id      TEXT NOT NULL,
  lot_id          TEXT NOT NULL,
  designation     TEXT NOT NULL,
  type            TEXT NOT NULL DEFAULT 'dossier_technique'
                  CHECK (type IN ('dossier_technique', 'plan', 'autre')),
  observations    TEXT,
  -- Renseigné quand la pièce a été remise : la ligne de visa_documents reçue.
  visa_document_id UUID REFERENCES visa_documents(id) ON DELETE SET NULL,
  position        INTEGER NOT NULL DEFAULT 0,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (lot_id, tenant_id) REFERENCES project_lots(id, tenant_id) ON DELETE CASCADE,
  FOREIGN KEY (project_id, tenant_id) REFERENCES projects(id, tenant_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_visa_a_fournir_lot ON visa_a_fournir(tenant_id, project_id, lot_id, position);

DROP TRIGGER IF EXISTS trg_touch_updated_at ON visa_a_fournir;
CREATE TRIGGER trg_touch_updated_at BEFORE UPDATE ON visa_a_fournir
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

ALTER TABLE visa_a_fournir ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON visa_a_fournir;
CREATE POLICY tenant_isolation ON visa_a_fournir USING (tenant_id = my_tenant_id());

-- ============================================================
-- Suivi des stagiaires (voir migrate_stagiaires.sql)
-- ============================================================
CREATE TABLE IF NOT EXISTS stagiaires (
  id                       TEXT PRIMARY KEY,
  tenant_id                UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  contact_id               TEXT,
  prenom                   TEXT NOT NULL DEFAULT '',
  nom                      TEXT NOT NULL,
  email                    TEXT,
  telephone                TEXT,
  -- Donnée personnelle : sert uniquement aux règles propres aux mineurs.
  date_naissance           DATE,
  ecole                    TEXT,
  formation                TEXT,
  niveau                   TEXT,
  tuteur_id                TEXT,
  mission                  TEXT,
  date_debut               DATE NOT NULL,
  date_fin                 DATE NOT NULL,
  heures_par_semaine       NUMERIC(4,1) NOT NULL DEFAULT 35
                           CHECK (heures_par_semaine > 0 AND heures_par_semaine <= 48),
  -- Jours ouvrés d'absence à retirer de la présence (calcul de la gratification).
  jours_absence            INTEGER NOT NULL DEFAULT 0 CHECK (jours_absence >= 0),
  -- Gratification mensuelle brute prévue à la convention.
  gratification_mensuelle  NUMERIC(10,2) CHECK (gratification_mensuelle IS NULL OR gratification_mensuelle >= 0),
  interrompu               BOOLEAN NOT NULL DEFAULT FALSE,
  date_interruption        DATE,
  notes                    TEXT,
  created_by               TEXT,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT stagiaires_dates_check CHECK (date_fin >= date_debut)
);

-- Cible d'une éventuelle clé composite (même convention que les autres tables).
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'stagiaires_id_tenant_id_key') THEN
    ALTER TABLE stagiaires ADD CONSTRAINT stagiaires_id_tenant_id_key UNIQUE (id, tenant_id);
  END IF;
END $$;

-- Le contact appartient au même cabinet. La clé composite a besoin de
-- contacts(id, tenant_id) UNIQUE : ce fichier passe AVANT migrate_zz_tenant_composite_fks,
-- il la pose donc lui-même (même nom, même garde).
-- Supprimer le contact détache la fiche (contact_id seul), il ne l'emporte pas.
-- `SET NULL (colonne)` demande PostgreSQL 15 ; avant, une clé simple, que
-- migrate_zz_tenant_composite_fks convertit ensuite comme les autres.
DO $$
BEGIN
  IF to_regclass('public.contacts') IS NULL THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname IN ('stagiaires_contact_tenant_fkey', 'stagiaires_contact_id_fkey')) THEN RETURN; END IF;

  IF current_setting('server_version_num')::int >= 150000 THEN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.contacts'::regclass AND conname = 'contacts_id_tenant_id_key') THEN
      ALTER TABLE public.contacts ADD CONSTRAINT contacts_id_tenant_id_key UNIQUE (id, tenant_id);
    END IF;
    ALTER TABLE stagiaires ADD CONSTRAINT stagiaires_contact_tenant_fkey
      FOREIGN KEY (contact_id, tenant_id) REFERENCES contacts(id, tenant_id)
      ON DELETE SET NULL (contact_id) DEFERRABLE;
  ELSE
    ALTER TABLE stagiaires ADD CONSTRAINT stagiaires_contact_id_fkey
      FOREIGN KEY (contact_id) REFERENCES contacts(id) ON DELETE SET NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_stagiaires_tenant_debut   ON stagiaires(tenant_id, date_debut DESC);
CREATE INDEX IF NOT EXISTS idx_stagiaires_tenant_contact ON stagiaires(tenant_id, contact_id);
CREATE INDEX IF NOT EXISTS idx_stagiaires_tenant_tuteur  ON stagiaires(tenant_id, tuteur_id);

-- Création conditionnelle : le rejeu à froid (electron/applySchema.cjs) repasse sur les
-- instructions échouées, et touch_updated_at() est définie par une migration plus tardive.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_touch_updated_at' AND tgrelid = 'stagiaires'::regclass) THEN
    CREATE TRIGGER trg_touch_updated_at BEFORE UPDATE ON stagiaires
      FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
  END IF;
END $$;

ALTER TABLE stagiaires ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON stagiaires;
CREATE POLICY tenant_isolation ON stagiaires USING (tenant_id = my_tenant_id());

-- Table servie par le seul backend (clé de service, qui contourne RLS) : les fiches portent des
-- données personnelles (dates de naissance, conventions) réservées aux administrateurs, managers et
-- au profil administratif, contrôle que RLS ne sait pas faire (la politique ne voit pas le rôle).
-- Aucun accès direct depuis le navigateur avec le jeton d'un membre du cabinet.
REVOKE ALL ON stagiaires FROM anon, authenticated;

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

-- ── Modèles de documents (voir supabase/migrate_document_models.sql) ─────────
CREATE TABLE IF NOT EXISTS document_models (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  type        TEXT NOT NULL,
  nom         TEXT NOT NULL,
  base        TEXT NOT NULL DEFAULT 'classique',
  config      JSONB NOT NULL DEFAULT '{}'::jsonb,
  est_defaut  BOOLEAN NOT NULL DEFAULT false,
  revision    INT NOT NULL DEFAULT 1,
  created_by  UUID,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_document_models_tenant_type ON document_models(tenant_id, type);
CREATE UNIQUE INDEX IF NOT EXISTS document_models_defaut_idx ON document_models(tenant_id, type) WHERE est_defaut;
ALTER TABLE document_models ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON document_models;
CREATE POLICY tenant_isolation ON document_models USING (tenant_id = my_tenant_id());
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS document_model_id UUID REFERENCES document_models(id) ON DELETE SET NULL;

-- ── Annulation des factures, avoirs et rectificatives (migrate_invoice_cancellation.sql) ──
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS cancelled_source TEXT;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS cancellation_reason TEXT;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS corrects_invoice_id TEXT;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS zoho_creditnote_id TEXT;
-- Préfixe des avoirs (défaut « AV »). Les avoirs partagent la séquence des
-- factures (série `invoice`) : la numérotation reste unique et continue.
ALTER TABLE settings ADD COLUMN IF NOT EXISTS num_prefix_avoir TEXT;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_corrects_invoice_tenant_fkey') THEN
    ALTER TABLE invoices ADD CONSTRAINT invoices_corrects_invoice_tenant_fkey
      FOREIGN KEY (corrects_invoice_id, tenant_id) REFERENCES invoices(id, tenant_id)
      ON DELETE SET NULL (corrects_invoice_id) DEFERRABLE;
  END IF;
END
$$;
CREATE INDEX IF NOT EXISTS idx_invoices_corrects_invoice ON invoices (tenant_id, corrects_invoice_id)
  WHERE corrects_invoice_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS invoice_status_events (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  invoice_id   TEXT NOT NULL,
  from_status  TEXT,
  to_status    TEXT NOT NULL,
  source       TEXT NOT NULL CHECK (source IN ('zoho_invoice', 'zoho_books', 'odoo', 'archioffice')),
  kind         TEXT NOT NULL DEFAULT 'status' CHECK (kind IN ('status', 'cancelled', 'restored', 'avoir', 'rectificative')),
  related_invoice_id TEXT,
  detail       TEXT,
  user_id      UUID,
  occurred_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (invoice_id, tenant_id) REFERENCES invoices(id, tenant_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_invoice_status_events_lookup
  ON invoice_status_events (tenant_id, invoice_id, occurred_at DESC);

ALTER TABLE invoice_status_events ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON invoice_status_events;
CREATE POLICY tenant_isolation ON invoice_status_events
  FOR ALL USING (tenant_id = my_tenant_id());

DO $$
BEGIN
  IF to_regprocedure('private.aal2_ok()') IS NOT NULL THEN
    EXECUTE 'DROP POLICY IF EXISTS aal2_required ON public.invoice_status_events';
    EXECUTE 'CREATE POLICY aal2_required ON public.invoice_status_events AS RESTRICTIVE FOR ALL TO authenticated '
         || 'USING ((SELECT private.aal2_ok())) WITH CHECK ((SELECT private.aal2_ok()))';
  END IF;
END
$$;

CREATE TABLE IF NOT EXISTS plan_qr_links (
  token          TEXT PRIMARY KEY,
  tenant_id      UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  project_id     TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  plan_id        TEXT NOT NULL,
  anchor_plan_id TEXT NOT NULL,
  plan_name      TEXT NOT NULL,
  plan_index     TEXT NOT NULL,
  plan_version   INTEGER NOT NULL DEFAULT 1,
  plan_date      TEXT,
  created_by     TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at     TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS plan_qr_links_actif_idx ON plan_qr_links (tenant_id, plan_id) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_plan_qr_links_anchor ON plan_qr_links (tenant_id, anchor_plan_id);
CREATE INDEX IF NOT EXISTS idx_plan_qr_links_project ON plan_qr_links (project_id);

ALTER TABLE plan_qr_links ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON plan_qr_links;
CREATE POLICY tenant_isolation ON plan_qr_links
  FOR ALL USING (tenant_id = my_tenant_id());

DO $$
BEGIN
  IF to_regprocedure('private.aal2_ok()') IS NOT NULL THEN
    EXECUTE 'DROP POLICY IF EXISTS aal2_required ON public.plan_qr_links';
    EXECUTE 'CREATE POLICY aal2_required ON public.plan_qr_links AS RESTRICTIVE FOR ALL TO authenticated '
         || 'USING ((SELECT private.aal2_ok())) WITH CHECK ((SELECT private.aal2_ok()))';
  END IF;
END
$$;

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

-- ── Métrés sur plans (supabase/migrate_metres.sql) ──
CREATE TABLE IF NOT EXISTS metre_pages (
  id                UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  tenant_id         UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  project_id        TEXT NOT NULL,
  -- Fichier d'origine : un plan (plans.id) ou un document (documents.id). Pas de
  -- clé étrangère : supprimer le fichier ne doit pas effacer les mesures.
  source_type       TEXT NOT NULL CHECK (source_type IN ('plan', 'document')),
  source_id         TEXT NOT NULL,
  page_number       INTEGER NOT NULL DEFAULT 1 CHECK (page_number >= 1),
  nom               TEXT NOT NULL,
  -- Dimensions de la page en unités PDF (viewport à l'échelle 1, rotation comprise).
  largeur           DOUBLE PRECISION NOT NULL CHECK (largeur > 0),
  hauteur           DOUBLE PRECISION NOT NULL CHECK (hauteur > 0),
  calage            JSONB,
  metres_par_unite  DOUBLE PRECISION CHECK (metres_par_unite IS NULL OR metres_par_unite > 0),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (id, tenant_id, project_id),
  UNIQUE (tenant_id, project_id, source_type, source_id, page_number),
  FOREIGN KEY (project_id, tenant_id) REFERENCES projects(id, tenant_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS metre_postes (
  id          UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  tenant_id   UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  project_id  TEXT NOT NULL,
  -- Repère affiché sur les plans (M01, M02...), attribué par le serveur.
  numero      INTEGER NOT NULL CHECK (numero >= 1),
  nom         TEXT NOT NULL,
  type        TEXT NOT NULL CHECK (type IN ('surface', 'lineaire', 'comptage')),
  couleur     TEXT NOT NULL CHECK (couleur ~ '^#[0-9a-fA-F]{6}$'),
  -- Poste linéaire seulement : longueur x hauteur = surface de mur.
  hauteur     DOUBLE PRECISION CHECK (hauteur IS NULL OR (hauteur > 0 AND type = 'lineaire')),
  coefficient DOUBLE PRECISION NOT NULL DEFAULT 1 CHECK (coefficient > 0),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (id, tenant_id, project_id),
  UNIQUE (tenant_id, project_id, numero),
  FOREIGN KEY (project_id, tenant_id) REFERENCES projects(id, tenant_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS metre_formes (
  id          UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  tenant_id   UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  project_id  TEXT NOT NULL,
  poste_id    UUID NOT NULL,
  page_id     UUID NOT NULL,
  nature      TEXT NOT NULL DEFAULT 'ajout' CHECK (nature IN ('ajout', 'deduction')),
  points      JSONB NOT NULL,
  -- Hauteur propre à une ouverture d'un poste linéaire.
  hauteur     DOUBLE PRECISION CHECK (hauteur IS NULL OR hauteur > 0),
  libelle     TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (poste_id, tenant_id, project_id) REFERENCES metre_postes(id, tenant_id, project_id) ON DELETE CASCADE,
  FOREIGN KEY (page_id, tenant_id, project_id) REFERENCES metre_pages(id, tenant_id, project_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_metre_formes_project ON metre_formes(tenant_id, project_id);
CREATE INDEX IF NOT EXISTS idx_metre_formes_poste ON metre_formes(poste_id, tenant_id, project_id);
CREATE INDEX IF NOT EXISTS idx_metre_formes_page ON metre_formes(page_id, tenant_id, project_id);

ALTER TABLE metre_pages  ENABLE ROW LEVEL SECURITY;
ALTER TABLE metre_postes ENABLE ROW LEVEL SECURITY;
ALTER TABLE metre_formes ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE metre_pages, metre_postes, metre_formes FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE metre_pages, metre_postes, metre_formes FROM authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE metre_pages, metre_postes, metre_formes TO service_role;
  END IF;
END
$$;

-- ============================================================
-- MIGRATION : rattachement d'un poste de métré à un lot de l'affaire
-- ============================================================
-- Facultatif. Supprimer un lot garde le poste et ses mesures (le rattachement
-- repasse à NULL). Après supabase/migrate_metres.sql.

ALTER TABLE metre_postes ADD COLUMN IF NOT EXISTS lot_id TEXT;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'metre_postes_lot_fk') THEN
    ALTER TABLE metre_postes ADD CONSTRAINT metre_postes_lot_fk
      FOREIGN KEY (lot_id, tenant_id) REFERENCES project_lots(id, tenant_id) ON DELETE SET NULL (lot_id);
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS idx_metre_postes_lot ON metre_postes(lot_id, tenant_id);

-- Annotations posées sur les pages de plan des métrés : texte, flèche, cote libre, cadre.
-- Elles n'entrent dans aucune quantité. Mêmes règles d'accès que les autres tables metre_*
-- (serveur seul) ; supprimer la page emporte ses annotations.
CREATE TABLE IF NOT EXISTS metre_annotations (
  id          UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  tenant_id   UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  project_id  TEXT NOT NULL,
  page_id     UUID NOT NULL,
  type        TEXT NOT NULL CHECK (type IN ('texte', 'fleche', 'cote', 'cadre')),
  points      JSONB NOT NULL,
  texte       TEXT,
  couleur     TEXT NOT NULL CHECK (couleur ~ '^#[0-9a-fA-F]{6}$'),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (page_id, tenant_id, project_id) REFERENCES metre_pages(id, tenant_id, project_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_metre_annotations_project ON metre_annotations(tenant_id, project_id);
CREATE INDEX IF NOT EXISTS idx_metre_annotations_page ON metre_annotations(page_id, tenant_id, project_id);

ALTER TABLE metre_annotations ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE metre_annotations FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE metre_annotations FROM authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE metre_annotations TO service_role;
  END IF;
END
$$;
