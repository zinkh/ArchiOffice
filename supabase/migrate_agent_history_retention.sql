-- Durée de conservation de l'historique des échanges avec les agents.
--
-- settings.agent_history_retention_days : nombre de jours pendant lesquels une discussion
-- ARCHIVÉE (agent_conversations.archived_at) est gardée, puis supprimée avec ses messages
-- par la purge quotidienne (server/agentHistoryRetention.ts).
--   NULL  = conservation sans limite (défaut : aucune suppression sans choix explicite).
--   7 à 3650 jours. La conversation en cours (archived_at NULL) n'est jamais purgée.
-- Réglée par un administrateur du cabinet depuis /agents/historique.

ALTER TABLE settings
  ADD COLUMN IF NOT EXISTS agent_history_retention_days INTEGER
  CHECK (agent_history_retention_days IS NULL OR agent_history_retention_days BETWEEN 7 AND 3650);
