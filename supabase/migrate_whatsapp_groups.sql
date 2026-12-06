-- Liaison d'un groupe WhatsApp à une affaire, via une passerelle Evolution API.
-- La passerelle appelle POST /api/whatsapp/webhook/:jeton à chaque message : le texte est archivé
-- dans whatsapp_messages et chaque fichier est déposé dans les Documents de l'affaire.
--
--   whatsapp_connections : un jeton secret par cabinet (seule l'empreinte est conservée).
--   whatsapp_groups      : un groupe (identifiant WhatsApp, jamais le nom) rattaché à une affaire.
--   whatsapp_messages    : le fil archivé ; l'unicité (group_id, wa_message_id) évite les doublons.

CREATE TABLE IF NOT EXISTS public.whatsapp_connections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL,
  instance_name TEXT NOT NULL DEFAULT '',
  created_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_event_at TIMESTAMPTZ,
  UNIQUE (tenant_id),
  UNIQUE (token_hash)
);

CREATE TABLE IF NOT EXISTS public.whatsapp_groups (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL,
  group_jid TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  enabled BOOLEAN NOT NULL DEFAULT true,
  created_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_message_at TIMESTAMPTZ,
  UNIQUE (tenant_id, group_jid)
);

CREATE INDEX IF NOT EXISTS idx_whatsapp_groups_project ON public.whatsapp_groups (tenant_id, project_id);

CREATE TABLE IF NOT EXISTS public.whatsapp_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  group_id UUID NOT NULL REFERENCES public.whatsapp_groups(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL,
  wa_message_id TEXT NOT NULL,
  author_name TEXT NOT NULL DEFAULT '',
  author_phone TEXT NOT NULL DEFAULT '',
  from_me BOOLEAN NOT NULL DEFAULT false,
  body TEXT NOT NULL DEFAULT '',
  file_name TEXT,
  media_status TEXT NOT NULL DEFAULT 'none' CHECK (media_status IN ('none', 'stored', 'failed', 'skipped')),
  media_error TEXT,
  document_id UUID,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (group_id, wa_message_id)
);

CREATE INDEX IF NOT EXISTS idx_whatsapp_messages_project ON public.whatsapp_messages (tenant_id, project_id, sent_at DESC);

ALTER TABLE public.whatsapp_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_messages ENABLE ROW LEVEL SECURITY;

-- Lecture réservée au cabinet ; toutes les écritures passent par l'API (supabaseAdmin), qui contrôle le rôle.
DROP POLICY IF EXISTS whatsapp_groups_read ON public.whatsapp_groups;
CREATE POLICY whatsapp_groups_read ON public.whatsapp_groups FOR SELECT USING (tenant_id = my_tenant_id());
DROP POLICY IF EXISTS whatsapp_messages_read ON public.whatsapp_messages;
CREATE POLICY whatsapp_messages_read ON public.whatsapp_messages FOR SELECT USING (tenant_id = my_tenant_id());
-- whatsapp_connections : aucune politique, donc inaccessible hors API (l'empreinte du jeton n'a pas à sortir).
