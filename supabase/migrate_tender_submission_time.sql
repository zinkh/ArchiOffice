-- Heure limite de remise des candidatures ou des offres d'un appel d'offres.
-- `submission_deadline` reste une date seule (tris, alertes et exports la lisent telle quelle) ;
-- l'heure est gardée à part, au format HH:mm (24 h), facultative.
ALTER TABLE tenders ADD COLUMN IF NOT EXISTS submission_time TEXT
  CHECK (submission_time IS NULL OR submission_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');
