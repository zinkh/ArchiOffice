-- Tags des références d'inspiration, saisis dans l'extension navigateur ou dans la fiche d'une référence.
-- Un tableau de textes suffit : les tags sont propres au cabinet et se proposent d'après ceux déjà posés.
-- Additive et rejouable. Une instance non migrée refuse l'écriture de tags en 503 (server/inspirationStore.ts).

ALTER TABLE inspiration_items ADD COLUMN IF NOT EXISTS tags TEXT[] NOT NULL DEFAULT '{}';
