-- Références d'inspiration publiques ou privées.
--
-- `inspiration_items.visibility` : 'private' (défaut, y compris pour l'existant) ou 'public'. Une référence publique
-- est visible par les utilisateurs de tous les cabinets.
-- `profiles.show_public_inspirations` : préférence personnelle, afficher ou non les références publiques des autres.
--
-- La politique RLS `tenant_isolation` reste telle quelle : lecture et écriture directes limitées au cabinet
-- propriétaire. Une politique de lecture des lignes publiques ouvrirait la ligne ENTIÈRE aux autres cabinets (affaire,
-- auteur, chemin du fichier). La lecture entre cabinets passe donc par le serveur, qui ne rend que les champs
-- partageables (server/routes/inspirationPublic.ts).
-- Additive et rejouable.

ALTER TABLE inspiration_items ADD COLUMN IF NOT EXISTS visibility TEXT NOT NULL DEFAULT 'private';
ALTER TABLE inspiration_items DROP CONSTRAINT IF EXISTS inspiration_items_visibility_check;
ALTER TABLE inspiration_items ADD CONSTRAINT inspiration_items_visibility_check
  CHECK (visibility IN ('private', 'public'));

CREATE INDEX IF NOT EXISTS idx_inspiration_items_public
  ON inspiration_items (created_at DESC) WHERE visibility = 'public';

ALTER TABLE profiles ADD COLUMN IF NOT EXISTS show_public_inspirations BOOLEAN NOT NULL DEFAULT true;
