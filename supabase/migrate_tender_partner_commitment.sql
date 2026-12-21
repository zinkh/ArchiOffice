ALTER TABLE public.tender_partner_solicitations
  ADD COLUMN IF NOT EXISTS other_team text NOT NULL DEFAULT 'unknown'
  CHECK (other_team IN ('unknown', 'free', 'same_lot', 'other_lot', 'unspecified_lot'));
