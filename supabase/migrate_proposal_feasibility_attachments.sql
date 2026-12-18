-- Pièces jointes rangées par rubrique d'une étude de faisabilité.
-- (Appliquée sur le projet ArchiOffice par le MCP Supabase : proposal_feasibility_section_attachments.)
--
-- attachment_ids : identifiants de lignes `documents` (resource_type = 'proposals',
-- resource_id = la proposition) rangées dans cette rubrique. Le fichier reste attaché à la
-- proposition ; la rubrique ne porte que le classement. Une pièce est rangée dans une seule rubrique
-- (le serveur retire l'identifiant des autres rubriques quand on la range). Un identifiant dont le
-- document a été supprimé est ignoré à la lecture.
ALTER TABLE proposal_feasibility_sections
  ADD COLUMN IF NOT EXISTS attachment_ids JSONB NOT NULL DEFAULT '[]'::jsonb;
