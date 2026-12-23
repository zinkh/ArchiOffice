-- Catalogue d'inspirations du cabinet.
--
-- `project_id` devient facultatif : une référence peut entrer au catalogue sans affaire (page Catalogue,
-- extension navigateur). `origin_item_id` désigne la première référence dont une copie est issue, pour ne pas
-- proposer deux fois la même image. Pas de clé étrangère : la copie a son propre fichier et survit à l'original.
-- Additive et rejouable. Une instance non migrée refuse l'écriture en 503 (server/routes/inspirationCatalogue.ts).

ALTER TABLE inspiration_items ALTER COLUMN project_id DROP NOT NULL;
ALTER TABLE inspiration_items ADD COLUMN IF NOT EXISTS origin_item_id TEXT;

CREATE INDEX IF NOT EXISTS idx_inspiration_items_tenant_created
  ON inspiration_items (tenant_id, created_at DESC);
