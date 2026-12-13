-- Journal des modifications faites par les agents dans le CCTP et le DPGF.
-- Une ligne par écriture d'agent : l'état AVANT (pour pouvoir annuler) et l'empreinte de l'état APRÈS
-- (pour refuser d'annuler si une personne a modifié le document entre-temps).
-- Seul « avant » est conservé, et il est vidé dès que la modification est validée ou annulée.
CREATE TABLE IF NOT EXISTS public.agent_changes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  user_id UUID NOT NULL,
  project_id TEXT NOT NULL,
  resource TEXT NOT NULL CHECK (resource IN ('cctp', 'dpgf')),
  action TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  before_data TEXT,
  after_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'validated', 'reverted')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_agent_changes_pending
  ON public.agent_changes (tenant_id, user_id, status, created_at DESC);

ALTER TABLE public.agent_changes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS agent_changes_owner ON public.agent_changes;
CREATE POLICY agent_changes_owner ON public.agent_changes
  USING (tenant_id = my_tenant_id() AND user_id = auth.uid())
  WITH CHECK (tenant_id = my_tenant_id() AND user_id = auth.uid());

-- Les routes API emploient supabaseAdmin et appliquent explicitement tenant_id ET user_id.
