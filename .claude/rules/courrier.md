---
paths:
  - "server/courrierReminders.ts"
  - "server/routes/courriers.ts"
  - "src/lib/courriers*.ts"
  - "src/hooks/useCourriers.ts"
  - "src/pages/Courrier*.tsx"
  - "src/components/courrier/**"
  - "supabase/migrate_courriers.sql"
---

# Courrier postal : registre et recommandés avec AR

- **Une table `courriers`** pour l'entrant et le sortant. Le numéro (`E-2026-001`, `S-2026-001`) est attribué par le
  serveur, réservé par l'index unique `(tenant_id, sens, annee, numero)`, jamais accepté du client et jamais modifié
  ensuite, même si la date du courrier change d'année.
- **En ligne seulement** : contrairement aux appels, pas de file d'attente hors ligne, puisque le numéro vient du serveur.
- **L'état affiché est calculé** (`etatCourrier`, `src/lib/courriers.ts`), jamais stocké : suivi postal d'abord pour un
  recommandé AR ou une remise en main propre sortants, sinon l'avancement (`statut`).
- **Rappel d'AR** (`server/courrierReminders.ts`) : une seule notification par dépôt, `DELAI_RAPPEL_AR_JOURS` (15) après
  `date_depot`, au responsable ou à défaut à l'auteur. Modifier la date de dépôt efface `rappel_ar_at`. Aucune
  interrogation de La Poste : tout se saisit à la main, la fiche n'offre qu'un lien de suivi.
- **Scans** : pièces de la GED (`resource_type = 'courriers'`), la catégorie porte la nature (Lettre, Preuve de dépôt,
  Avis de réception, Décharge, Autre). Un courrier qui a des pièces ne se supprime pas (409 `COURRIER_HAS_FILES`).
- **Enregistrement explicite**, champs modifiés seulement, avec `base_updated_at` (409 `DOC_STALE`).
- **Affaire archivée** : lecture seule (`TABLES_RATTACHEES`, `server/archivedProjectGuard.ts`).
- Tests : `tests/courriers.test.ts`, `src/lib/__tests__/courriers.test.ts`, `src/lib/__tests__/courriersExport.test.ts`.
