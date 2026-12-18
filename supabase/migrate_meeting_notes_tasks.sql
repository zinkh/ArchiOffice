-- Notes de réunion en blocs (éditeur de la Base de données) et tâches créées depuis une réunion.
-- Voir src/lib/meetingNotesDoc.ts, src/components/reunions/ et server/routes/meetingTaskAssignees.ts.
--
-- meetings.notes_doc : document Tiptap (JSON) des notes. `meetings.notes` reste le texte brut,
--   recalculé à chaque enregistrement : agents, recherche, anciens écrans et exports le lisent toujours.
--   Une réunion sans notes_doc (notes saisies avant cette migration) s'ouvre depuis `notes`.
-- tasks.meeting_id : réunion où la tâche a été décidée (la tâche reste si la réunion est supprimée).
-- tasks.assignee_kind : membre (de l'équipe, assignee_id), entreprise (titulaire d'un lot) ou cotraitant.
-- tasks.assignee_contact_id / assignee_label : fiche contact de l'entreprise ou du cotraitant, et son nom
--   figé à l'attribution (renommer le contact ne réécrit pas les tâches déjà données).
-- Additive et rejouable.
ALTER TABLE meetings ADD COLUMN IF NOT EXISTS notes_doc JSONB;

ALTER TABLE tasks ADD COLUMN IF NOT EXISTS meeting_id TEXT REFERENCES meetings(id) ON DELETE SET NULL;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS assignee_kind TEXT;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS assignee_contact_id TEXT;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS assignee_label TEXT;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tasks_assignee_kind_check') THEN
    ALTER TABLE tasks ADD CONSTRAINT tasks_assignee_kind_check
      CHECK (assignee_kind IS NULL OR assignee_kind IN ('membre', 'entreprise', 'cotraitant'));
  END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS tasks_meeting_idx ON tasks (tenant_id, meeting_id) WHERE meeting_id IS NOT NULL;
