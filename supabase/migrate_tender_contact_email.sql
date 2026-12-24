-- Mail de contact de l'acheteur, lu dans l'avis BOAMP ou TED (bouton « Écrire au contact »
-- de l'appel d'offres).
ALTER TABLE tender_rss_matches ADD COLUMN IF NOT EXISTS contact_email TEXT;
ALTER TABLE tenders ADD COLUMN IF NOT EXISTS contact_email TEXT;
