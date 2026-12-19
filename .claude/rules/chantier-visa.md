# Chantier : suivi VISA des documents d'exécution

> Règles du suivi VISA (remplace le tableau Excel « Suivi VISA »). Chargées quand Claude lit un fichier correspondant aux chemins ci-dessus.

## Modèle de données (`supabase/migrate_visa_suivi.sql`)

- **Une fiche = un envoi** d'une entreprise pour un lot : table `visas` (existante, étendue : `lot_id`, `entreprise_nom`,
  `entreprise_key`, `contact_id`, `numero_envoi`, `date_reception`, `date_visa`, `import_key`). Les anciennes fiches
  (sans `numero_envoi`) sont conservées telles quelles et restent dans l'ancienne liste de l'onglet VISA.
- **Plusieurs documents par fiche** : table `visa_documents` (type `dossier_technique` / `plan` / `autre`, désignation,
  émetteur, indice, dates, nombre d'exemplaires, état `en_attente` / `V` / `VO` / `R` / `SO`, observations, `document_id`
  pour le fichier joint, `suite_key`, `position`, `import_key`). Un nouvel indice est une NOUVELLE ligne de la même
  `suite_key` : l'historique est conservé. `visa_a_fournir` porte les documents à fournir par lot.
- **RLS par `tenant_id`** (`tenant_isolation`), clés étrangères composites : une fiche, une ligne ou un lot d'un autre
  cabinet est refusé (400 pour un identifiant du corps, 404 pour celui de l'URL, même message qu'il soit étranger ou
  inexistant). La politique « Authenticated full access » de `visas` a été retirée.
- **Entreprise figée sur la fiche** (nom et `entreprise_key`, plus `contact_id` s'il existe) : renommer le contact ne
  réécrit pas les fiches déjà émises.

## Règles à garder

- **Numéro d'envoi** : max + 1 par (affaire, lot, entreprise), réservé par l'insertion de la fiche (index unique
  `visas_envoi_idx`, nouvel essai sur `23505`). Jamais saisi par une personne ni par un agent.
- **Statut d'une fiche calculé** d'après l'état de ses lignes (`statutFiche`, `src/lib/visaSuivi.ts`) ; une fiche sans
  ligne garde le sien. Le serveur le recalcule après chaque écriture de ligne.
- **Récapitulatif** : dernier indice de chaque suite par défaut, `historique` pour tous ; les filtres s'appliquent après le
  choix du dernier indice.
- **Mentions des documents** : « VO = à intégrer avec un nouvel indice. R = interdiction de mise en œuvre, à représenter
  avec un nouvel indice. Le visa ne dégage pas l'entreprise de sa responsabilité et n'engage pas l'avis des autres
  intervenants (bureaux d'études, bureau de contrôle). » (`MENTIONS_VISA`, `src/lib/visaExport.ts`).
- **Exports** PDF et Excel de la fiche et du récapitulatif : `src/lib/visaExport.ts`, charte du cabinet
  (`exports-charte.md`), noir, blanc et gris, la couleur seulement pour les états.
- **Entreprise et destinataires** : toujours choisis dans les contacts (`ContactAutocomplete`, `ContactModal`).
- **Suppression** dans la fiche : `useConfirmDialog`, jamais `window.confirm()`.

## Import Excel du tableau « Suivi VISA »

Le navigateur lit le classeur (`src/lib/visaImportXlsx.ts`, une feuille par lot) et le serveur fait l'aperçu puis
l'écriture (`server/routes/visaSuiviImport.ts`, `POST .../import/preview` ne crée rien, `.../import/commit`).

- Les documents d'un même lot, d'une même entreprise et d'une même date de réception forment UNE fiche ; les intertitres
  sont ignorés ; les lignes sans date ou ambiguës sont listées pour validation (`sans_date` : `fiche_sans_date`,
  `precedente` ou `ignorer`).
- **Aucun doublon au second import** : empreinte `import_key` (sha1 de la clé de groupe, de la suite, de l'indice et d'un
  compteur d'occurrence). Documents à fournir dédoublonnés sur la désignation normalisée.
- Choix par feuille : `lot_id`, `contact_id`, `ignorer`. Un classeur multi-lots exige un choix de lot. Les dates des
  colonnes « Ex. » et « Etat » ne sont pas interprétées, les observations de feuille ne sont pas importées.
- Limites : 80 feuilles, 3 000 lignes par feuille.

## Fichiers

| Rôle | Fichier |
|---|---|
| Logique pure | `src/lib/visaSuivi.ts`, `src/lib/visaImportParser.ts`, `src/lib/visaImportXlsx.ts` |
| Routes | `server/routes/visaSuivi.ts`, `server/routes/visaSuiviImport.ts` |
| Client API | `src/lib/visaSuiviApi.ts` |
| Écrans | `src/components/visa/` (`VisaSuivi`, `VisaFicheEditor`, `VisaRecap`, `VisaImportDialog`, `visaUi`) |
| Exports | `src/lib/visaExport.ts` |
| Agents et MCP | `manage_visas` (`packages/archioffice-agents/src/server/visaSuiviTool.ts`) |
| Tests | `tests/visaSuivi.test.ts`, `tests/visaSuiviImport.test.ts`, `tests/agentVisaTool.test.ts`, `src/lib/__tests__/visaSuivi.test.ts`, `src/lib/__tests__/visaImportParser.test.ts` |

## Circuit de validation (React Flow)

Le cabinet dessine ses circuits dans Paramètres > Circuits de validation (administrateurs) et les lance depuis une
fiche VISA. Même moteur prévu pour les factures et situations (`domaine` : `visa` | `facture` | `situation`, seul
`visa` a un adaptateur dans `server/validationCircuits.ts`).

- **Données** (`supabase/migrate_validation_circuits.sql`) : `validation_circuits` (graphe jsonb, `par_defaut` unique
  par cabinet et domaine, `revision` pour 409 `DOC_STALE`), `validation_instances` (graphe et valideurs FIGÉS au
  lancement, un seul `en_cours` par objet), `validation_actions` (journal des décisions). RLS `tenant_isolation`.
- **Moteur pur** (`src/lib/validationCircuit.ts`) : l'état se recalcule en rejouant les décisions (`calculerEtat`),
  `statut`, `etapes_actives` et `attendus` ne sont qu'une copie. Plusieurs liens « approuve » = parallèle ;
  `jonction` attend toutes les branches entrantes ; règle `un` ou `tous` ; un rejet annule les étapes en cours et
  suit la sortie « rejete » (sinon fin rejetée) ; boucle sans rejet refusée par `validerGraphe`.
- **Valideurs** par personne ou par rôle tenu dans le cabinet (`tenant_memberships.role`), résolus au lancement ;
  une étape sans personne bloque le lancement (`ETAPE_SANS_VALIDEUR`). Un rejet doit être motivé.
- **Notifications** : `notifyUsers` (catégorie `validation`) et e-mail plateforme à l'ouverture d'une étape et à la
  fin ; relances des étapes en retard (`delai_jours`) toutes les `VALIDATION_REMINDERS_INTERVAL_HOURS` (défaut 6),
  au plus une par étape et par 24 h, plus le bouton « Relancer ».
- **Effet** : un circuit approuvé renseigne `visas.date_visa` s'il est vide ; les états des documents ne changent pas.
- **Écrans** : `src/components/validation/` (`CircuitEditor`, `CircuitNodes`, `CircuitSuivi`,
  `CircuitsValidationSettings`). React Flow : `@xyflow/react/dist/base.css` seul, `forceColorMode` (v13) suit la
  classe `dark`, couleurs en `var(--tblr-*)`, styles des commandes sous `.circuit-flow` dans `src/index.css`.
- **Tests** : `src/lib/__tests__/validationCircuit.test.ts`, `tests/validationCircuits.test.ts`.
