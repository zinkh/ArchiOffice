-- Historique des échanges avec les agents, classé par affaire.
--
-- Jusqu'ici : UNE conversation par (agent, personne) et « Nouvelle discussion »
-- la supprimait pour de bon. Désormais une conversation est ARCHIVÉE (archived_at)
-- et une nouvelle s'ouvre ; la conversation courante est celle où archived_at est NULL.
--
--   project_id            affaire à laquelle l'échange est classé (NULL = sans affaire).
--                         Posée d'office par la première affaire ouverte à l'écran,
--                         modifiable depuis l'écran Historique.
--   archived_at           date d'archivage ; NULL = conversation courante.
--   message_count         nombre de messages (évite de relire tout l'historique pour la liste).
--   last_message_preview  début de la dernière réponse, pour la liste.
--
-- Additive : un ancien serveur continue de fonctionner tant qu'aucune conversation
-- n'est archivée (une seule ligne par agent et personne).

ALTER TABLE agent_conversations
  ADD COLUMN IF NOT EXISTS project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS message_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_message_preview TEXT;

-- L'unicité (agent, personne) ne vaut plus que pour la conversation courante.
ALTER TABLE agent_conversations DROP CONSTRAINT IF EXISTS agent_conversations_agent_id_user_id_key;
CREATE UNIQUE INDEX IF NOT EXISTS agent_conversations_current_idx
  ON agent_conversations (agent_id, user_id) WHERE archived_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_agent_conv_history
  ON agent_conversations (tenant_id, user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_agent_conv_project
  ON agent_conversations (project_id) WHERE project_id IS NOT NULL;

-- Reprise de l'existant : compteurs, aperçu et titre des conversations déjà là.
UPDATE agent_conversations c SET
  message_count = s.n,
  last_message_preview = left(s.last_assistant, 160),
  title = COALESCE(c.title, left(s.first_user, 80))
FROM (
  SELECT m.conversation_id,
         count(*) AS n,
         (array_agg(m.content ORDER BY m.created_at DESC) FILTER (WHERE m.role = 'assistant'))[1] AS last_assistant,
         (array_agg(m.content ORDER BY m.created_at ASC)  FILTER (WHERE m.role = 'user'))[1]      AS first_user
  FROM agent_messages m
  GROUP BY m.conversation_id
) s
WHERE s.conversation_id = c.id AND c.message_count = 0;
