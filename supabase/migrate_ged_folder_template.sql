-- Modèle de dossiers par phase pour la GED d'un cabinet.
--
-- settings.ged_folder_template : objet JSON { "<phase>": ["Plans", "Plans/Structure", ...] }, un chemin par
-- dossier libre à créer (3 niveaux au plus). NULL = aucun modèle. Appliqué à la demande sur une affaire
-- (POST /api/projects/:id/document-folders/apply-template), sans jamais rien supprimer ni dupliquer.
ALTER TABLE settings ADD COLUMN IF NOT EXISTS ged_folder_template JSONB;
