-- Tags des pages de la « Base de données » du cabinet, posés à l'écran, par un agent IA ou par le MCP.
-- Un tableau de textes, comme pour les références d'inspiration (migrate_inspiration_tags.sql).
-- Additive et rejouable. Sans elle, les pages se lisent toujours et l'écriture de tags répond 503
-- (server/routes/knowledgeBase.ts). S'exécute après migrate_kb_pages.sql (ordre des noms de fichiers).

ALTER TABLE kb_pages ADD COLUMN IF NOT EXISTS tags TEXT[] NOT NULL DEFAULT '{}';
