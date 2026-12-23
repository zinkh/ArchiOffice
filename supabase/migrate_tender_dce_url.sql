-- Adresse du DCE sur le profil d'acheteur, lue dans l'avis BOAMP ou TED et modifiable
-- sur l'appel d'offres (bouton « Ouvrir le DCE »).
ALTER TABLE tender_rss_matches ADD COLUMN IF NOT EXISTS dce_url TEXT;
ALTER TABLE tenders ADD COLUMN IF NOT EXISTS dce_url TEXT;
