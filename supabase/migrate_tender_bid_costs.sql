-- Les dossiers existants restent sans bilan jusqu’à la première saisie.
ALTER TABLE public.tenders ADD COLUMN IF NOT EXISTS bid_costs jsonb;
