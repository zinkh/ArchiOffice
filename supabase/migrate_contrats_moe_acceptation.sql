-- Contrat de maîtrise d'œuvre créé à l'acceptation d'une proposition.
--  - proposals.type_moa : type de maître d'ouvrage (NULL = à préciser). Un marché public
--    n'ouvre jamais de contrat automatique ;
--  - proposal_specialties.role : cotraitant du groupement ou sous-traitant ;
--  - contrats_moe.conventions : forme du groupement et conventions annexées au contrat ;
--  - settings.contrat_marche_public : à l'acceptation d'un marché public, demander s'il faut
--    créer le contrat ('demander') ou proposer seulement l'import des pièces signées ('importer').
-- Additive et rejouable. Aucune ligne existante ne change de sens.
ALTER TABLE proposals ADD COLUMN IF NOT EXISTS type_moa TEXT;
ALTER TABLE proposal_specialties ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'cotraitant';
ALTER TABLE contrats_moe ADD COLUMN IF NOT EXISTS conventions JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE settings ADD COLUMN IF NOT EXISTS contrat_marche_public TEXT NOT NULL DEFAULT 'demander';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'proposals_type_moa_check') THEN
    ALTER TABLE proposals ADD CONSTRAINT proposals_type_moa_check
      CHECK (type_moa IN ('prive', 'public', 'copropriete'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'proposal_specialties_role_check') THEN
    ALTER TABLE proposal_specialties ADD CONSTRAINT proposal_specialties_role_check
      CHECK (role IN ('cotraitant', 'sous_traitant'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'settings_contrat_marche_public_check') THEN
    ALTER TABLE settings ADD CONSTRAINT settings_contrat_marche_public_check
      CHECK (contrat_marche_public IN ('demander', 'importer'));
  END IF;
END $$;
