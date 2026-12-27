-- Migration : les inspirations du cabinet deviennent un périmètre de TOUS les agents
--
-- Ajoute la ressource `inspirations` (packages/archioffice-agents/src/types.ts) à `action_scopes` de chaque
-- agent, modèles système et agents déjà instanciés. Elle permet de chercher, ajouter (par un lien) et modifier
-- une référence ; ni la supprimer, ni la rendre publique. Un cabinet la décoche depuis /agents/:id/edit.
-- Ajoute une entrée sans en retirer aucune. Idempotente : rejouée, elle ne change plus rien.

UPDATE agents
   SET action_scopes = array_append(coalesce(action_scopes, ARRAY[]::text[]), 'inspirations')
 WHERE NOT ('inspirations' = ANY (coalesce(action_scopes, ARRAY[]::text[])));
