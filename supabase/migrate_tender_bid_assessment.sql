-- Seuls les choix du cabinet sont persistés. Les suggestions sont recalculées.
ALTER TABLE public.tenders ADD COLUMN IF NOT EXISTS bid_assessment jsonb;
