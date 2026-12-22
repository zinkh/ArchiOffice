ALTER TABLE public.tenant_award_notices ADD COLUMN IF NOT EXISTS project_facets jsonb;
ALTER TABLE public.tenders ADD COLUMN IF NOT EXISTS project_facets jsonb;
