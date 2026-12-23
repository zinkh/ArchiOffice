---
paths:
  - "src/components/inspiration/**"
  - "src/components/projectDetail/InspirationBoards.tsx"
  - "src/pages/InspirationCatalogue.tsx"
  - "src/lib/inspiration*.ts"
  - "server/inspirationStore.ts"
  - "server/routes/inspiration*.ts"
---

# Inspirations, planches et catalogue du cabinet

- **Principes de Gestalt (Pinterest), sans sa bibliothèque** : mosaïque à colonne la plus courte
  (`src/lib/inspirationMasonry.ts`), actions au survol (toujours visibles au doigt), fiche en grand, annulation
  dans le message de confirmation. Couleurs `var(--tblr-*)`. Rayon de 16 px réservé à `.inspiration-image` et
  `.inspiration-sheet` (exception de `DESIGN.md`).
- **Catalogue** (`/inspirations`, `GET /api/inspiration-catalogue`) : toutes les `inspiration_items` du cabinet, plus
  celles sans affaire (`project_id` nul, déposées avec `general=1`). Limité aux 1 000 plus récentes (`truncated`).
- **Reprendre une image dans une affaire** (`POST /api/inspiration-items/:id/copy`) copie physiquement le fichier :
  supprimer l'original ne casse pas la copie. `origin_item_id` désigne la première image de la chaîne et évite
  les doublons, dans le catalogue comme dans les propositions.
- **Propositions** (`src/lib/inspirationProposals.ts`) : classement par catégorie, mots communs, phase et date, sans IA.
  Une image déjà reprise dans l'affaire n'est plus proposée.
- **Extension navigateur** (dépôt distinct) : `POST /api/inspiration-items` en multipart, champs `file`, `title`,
  `source_url`, `phase`, `category`, et `general=1` (catalogue) ou `project_id` (affaire). Sans l'un des deux : 400.
- **Migration** `supabase/migrate_inspiration_catalogue.sql` (`project_id` facultatif, `origin_item_id`). Tant qu'elle
  n'est pas appliquée, la copie et le dépôt sans affaire répondent 503 `INSPIRATION_CATALOGUE_NOT_MIGRATED`.
- **Tests** : `tests/inspirationCatalogue.test.ts`, `src/lib/__tests__/inspiration*.test.ts`.
