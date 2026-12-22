-- Migration : le suivi des stagiaires devient un périmètre des agents « secrétaire » (Sophie)
--
-- Le périmètre `stagiaires` (packages/archioffice-agents/src/types.ts) ouvre l'outil manage_stagiaires
-- (lecture et modification des fiches de l'onglet Stagiaires d'Équipe et RH). Il s'ajoute au modèle
-- système `secretaire` et aux agents déjà instanciés depuis lui, comme AGENT_DEFAULT_ACTION_SCOPES le
-- fait pour un agent activé ensuite. L'accès réel reste celui de la personne qui parle à l'agent : la
-- route /api/stagiaires est réservée aux administrateurs, managers et au profil administratif.
-- Elle ajoute une entrée, n'en retire ni n'en remplace aucune. Un cabinet qui n'en veut pas la décoche
-- depuis /agents/:id/edit. Idempotente.

UPDATE agents
   SET action_scopes = array_append(coalesce(action_scopes, ARRAY[]::text[]), 'stagiaires')
 WHERE slug = 'secretaire'
   AND NOT ('stagiaires' = ANY (coalesce(action_scopes, ARRAY[]::text[])));
