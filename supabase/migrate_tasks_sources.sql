-- Tâches alimentées automatiquement depuis le chantier (onglet Tâches d'une affaire).
-- Voir server/taskSync.ts et src/lib/taskSync.ts.
--
-- source_type : origine de la tâche (observation, observation_relance, reserve_opr,
--   reserve_gpa, jalon, visa). NULL pour une tâche saisie à la main.
-- source_key  : clé stable de l'élément source (« observation:<id> », « reserves:opr:<entreprise> »...).
--   L'index unique (tenant_id, source_key) empêche deux tâches pour la même source ;
--   les tâches manuelles ont une clé NULL, que Postgres ne compare pas.
-- source_ref  : détail utile à l'écran (libellé, onglet à ouvrir, nombre d'éléments, fermeture auto).
-- dismissed_at : tâche automatique masquée par l'utilisateur. Elle reste en base pour que la
--   synchronisation suivante ne la recrée pas.
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS source_type TEXT;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS source_key TEXT;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS source_ref JSONB;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS dismissed_at TIMESTAMPTZ;

CREATE UNIQUE INDEX IF NOT EXISTS tasks_source_key_idx ON tasks (tenant_id, source_key);
CREATE INDEX IF NOT EXISTS tasks_project_source_idx ON tasks (tenant_id, project_id) WHERE source_key IS NOT NULL;

-- Observation adressée à l'agence (maîtrise d'œuvre) : elle devient une tâche de l'agence.
ALTER TABLE observations ADD COLUMN IF NOT EXISTS pour_agence BOOLEAN NOT NULL DEFAULT false;
