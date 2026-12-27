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
- **Publique ou privée** (`visibility`, privée par défaut) : une référence publique est visible par tous les cabinets.
  La RLS reste fermée au cabinet ; la lecture entre cabinets passe par `server/routes/inspirationPublic.ts`, dont
  `publicView` ne rend ni cabinet, ni affaire, ni auteur, ni chemin de fichier. Ne jamais rendre une ligne brute.
  Le choix de voir celles des autres est personnel (`profiles.show_public_inspirations`). La reprise dans une affaire
  crée une copie privée qui garde le lien. Migration `supabase/migrate_inspiration_visibility.sql` ; sans elle : 503
  `INSPIRATION_VISIBILITY_NOT_MIGRATED`, et l'écran masque les interrupteurs.
- **Propositions** (`src/lib/inspirationProposals.ts`) : classement par catégorie, mots communs, phase et date, sans IA.
  Une image déjà reprise dans l'affaire n'est plus proposée.
- **Extension navigateur** (dépôt distinct) : `POST /api/inspiration-items` en multipart, champs `file`, `title`,
  `source_url`, `phase`, `category`, `tags`, `visibility`, et `general=1` (catalogue) ou `project_id` (affaire). Sans l'un des deux : 400.
- **Tags** (`tags`, tableau de textes, `src/lib/inspirationTags.ts`) : saisis dans l'extension ou dans la fiche, filtrés
  dans le catalogue, pris en compte par la recherche et les propositions. `GET /api/inspiration-tags` rend ceux du
  cabinet, les plus utilisés d'abord. `POST` et `PUT` acceptent un tableau, un tableau JSON (multipart) ou une saisie
  à virgules. Une copie et une référence publique gardent leurs tags. Migration `supabase/migrate_inspiration_tags.sql` ;
  sans elle : 503 `INSPIRATION_TAGS_NOT_MIGRATED` à l'écriture, `enabled: false` à la lecture.
- **Partage depuis Android** (`src/pages/ShareTarget.tsx`) : une référence par image, sinon une par lien avec
  `fetch_preview=1`, où le serveur recopie l'image annoncée par la page (`server/linkPreviewImage.ts`, hôtes publics
  seulement, pas de SVG). Sans image trouvée, la référence garde le lien.
- **Migration** `supabase/migrate_inspiration_catalogue.sql` (`project_id` facultatif, `origin_item_id`). Tant qu'elle
  n'est pas appliquée, la copie et le dépôt sans affaire répondent 503 `INSPIRATION_CATALOGUE_NOT_MIGRATED`.
- **Agents et MCP** : ressource `inspirations` (`AGENT_RESOURCES`), donnée à tous les agents par
  `supabase/migrate_agent_inspirations_scope.sql`. Recherche, ajout d'un lien (image de la page récupérée par
  `fetch_preview`) et modification ; pas de suppression ni de changement de visibilité, réservés à l'écran.
- **Tests** : `tests/inspirationCatalogue.test.ts`, `tests/inspirationPublic.test.ts`, `src/lib/__tests__/inspiration*.test.ts`.
