-- ============================================================
-- MIGRATION : suivi des stagiaires (ressources humaines)
-- ============================================================
--
-- Une fiche par stage. Le stagiaire est une fiche CONTACT du cabinet : il n'a pas
-- de compte ArchiOffice et n'entre ni dans l'équipe, ni dans les quotas
-- d'utilisateurs, ni dans le suivi du temps ou des congés.
--
-- Le nom, l'e-mail et le téléphone sont repris du contact à chaque lecture ; les
-- colonnes `prenom`, `nom`, `email` et `telephone` n'en gardent qu'un instantané,
-- pour que la fiche (et l'attestation) survive à la suppression du contact.
-- `tuteur_id` est l'identifiant d'une personne de l'équipe, en TEXTE sans clé
-- étrangère, comme project_members.user_id : l'appartenance au cabinet se vérifie
-- côté serveur (findMembership).
--
-- La convention de stage, l'attestation et l'évaluation sont des pièces jointes
-- génériques (documents.resource_type = 'stagiaires'), pas une table de plus.
--
-- Idempotente : peut être rejouée sans effet.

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
