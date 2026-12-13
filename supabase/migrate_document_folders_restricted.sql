-- Dossiers de la GED à accès restreint.
--
-- document_folders.restricted : un dossier restreint (et tout ce qu'il contient, sous-dossiers compris) n'est vu et
-- modifiable que par les rôles de direction (admin, manager, pm). Les autres rôles ne le voient ni dans la GED,
-- ni dans la synchronisation du poste, ni dans le contexte des agents. Voir server/folderRestrictions.ts.
ALTER TABLE document_folders ADD COLUMN IF NOT EXISTS restricted BOOLEAN NOT NULL DEFAULT false;
