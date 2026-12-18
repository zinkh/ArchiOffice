-- ============================================================
-- ArchiOffice — Migration : importance apprise des expéditeurs de mails
-- ============================================================
-- La revue matinale des mails (server/agentMailReview.ts) ne crée plus de
-- brouillon : chaque mail qui attend une réponse devient une mission à valider.
-- Le sort de ces missions apprend, par personne et par expéditeur, ce qui
-- compte (server/mailImportance.ts) :
--   proposed  : missions de réponse créées pour cet expéditeur ;
--   answered  : réponse envoyée ou tâche validée ;
--   dismissed : mission annulée (proposition jugée inutile).
-- Un expéditeur toujours écarté n'est plus relu ; la personne remet un
-- expéditeur à zéro depuis Réglages (DELETE /api/agent-mail-review/senders/:id).

CREATE TABLE IF NOT EXISTS mail_sender_importance (
  id                UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  tenant_id         UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id           UUID NOT NULL,
  -- Adresse normalisée (minuscules), jamais le nom affiché.
  sender            TEXT NOT NULL CHECK (sender = lower(sender) AND length(sender) BETWEEN 3 AND 320),
  proposed          INTEGER NOT NULL DEFAULT 0 CHECK (proposed >= 0),
  answered          INTEGER NOT NULL DEFAULT 0 CHECK (answered >= 0),
  dismissed         INTEGER NOT NULL DEFAULT 0 CHECK (dismissed >= 0),
  last_feedback_at  TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, user_id, sender)
);

CREATE INDEX IF NOT EXISTS idx_mail_sender_importance_user
  ON mail_sender_importance(tenant_id, user_id, updated_at DESC);

ALTER TABLE mail_sender_importance ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "tenant_isolation" ON mail_sender_importance;
CREATE POLICY "tenant_isolation" ON mail_sender_importance
  USING (tenant_id = my_tenant_id()) WITH CHECK (tenant_id = my_tenant_id());

-- Reprise de l'historique : les missions déjà issues de la revue des mails
-- (source_ref « review:... ») donnent le point de départ de l'apprentissage.
WITH sources AS (
  SELECT
    m.tenant_id,
    m.created_by AS user_id,
    -- Ligne « De : » d'abord, puis l'adresse qu'elle contient (deux motifs
    -- simples : un seul motif paresseux tronquait « .com » en « .co »).
    lower(substring(substring(m.source_excerpt FROM '(?n)^De : .*$') FROM '[A-Za-z0-9._%+''-]+@[A-Za-z0-9.-]+\.[A-Za-z]+')) AS sender,
    m.status,
    m.created_task_id,
    m.updated_at
  FROM agent_missions m
  WHERE m.source_ref LIKE 'review:%' AND m.created_by IS NOT NULL
)
INSERT INTO mail_sender_importance (tenant_id, user_id, sender, proposed, answered, dismissed, last_feedback_at)
SELECT
  tenant_id, user_id, sender,
  count(*),
  count(*) FILTER (WHERE status = 'completed' AND created_task_id IS NOT NULL),
  count(*) FILTER (WHERE status = 'cancelled'),
  max(updated_at) FILTER (WHERE status = 'cancelled' OR (status = 'completed' AND created_task_id IS NOT NULL))
FROM sources
WHERE sender IS NOT NULL
GROUP BY tenant_id, user_id, sender
ON CONFLICT (tenant_id, user_id, sender) DO NOTHING;
