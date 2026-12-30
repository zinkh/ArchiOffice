---
paths:
  - "src/pages/Proposals.tsx"
  - "src/pages/TenderDetail.tsx"
  - "src/pages/Tenders*.tsx"
  - "src/components/proposal/**"
  - "src/components/Tender*.tsx"
  - "src/lib/proposal*.ts"
  - "src/lib/feasibility*.ts"
  - "src/lib/terrainParcelles.ts"
  - "src/lib/pdfPagination.ts"
  - "server/routes/proposal*.ts"
  - "server/routes/tender*.ts"
  - "server/feasibilitySiteData.ts"
  - "server/proposalContrat.ts"
  - "src/lib/contrat*.ts"
  - "src/lib/conventions*.ts"
  - "src/components/contrat/**"
  - "src/pages/Contrats.tsx"
  - "server/tenderAiTriage.ts"
---

# Propositions, appels d'offres, faisabilité

> Règles extraites du CLAUDE.md racine, sans modification de contenu. Chargées quand Claude lit un fichier correspondant aux chemins ci-dessus.

### Tableau de bord des appels d'offres

Premier onglet de `/tenders`, ouvert par défaut (`src/components/TenderDashboard.tsx`, calcul pur `shared/tenderDashboard.ts`,
`tests/tenderDashboard.test.ts`) : échéances des 30 prochains jours, dossiers sans date limite, consultations échues (brouillon dont
la date limite est passée), candidatures sans sollicitation (ni ligne `tender_partner_solicitations` au-delà de `a_solliciter`, ni
cotraitant nommé dans `tender_specialties`). Archivé ou décision `pass` : jamais affiché. Une lecture en échec affiche une erreur et
« Réessayer », jamais des compteurs à zéro. Les sollicitations viennent de `GET /api/tender-partner-solicitations?view=summary`.
**Changer le statut ou archiver depuis une liste passe par `PUT /api/tenders/:id/tracking`** : `PUT /api/tenders/:id` remplace les
jalons et les efface quand `milestones_list` est absent du corps.

### Pré-tri IA de la veille : propositions avec identifiant AO-IA

Onglet « Propositions IA » de `/appels-offres` (`TenderRssAiProposals.tsx`), à côté de la veille RSS, qui reste
la seule source des annonces (flux RSS, BOAMP, TED : `tender_rss_matches`). L'IA les **note et les propose**, elle ne
change jamais leur statut : écarter, surveiller (puis convertir en appel d'offres) restent des gestes de l'architecte,
avec annulation. Migration `supabase/migrate_tender_rss_ai_triage.sql` (colonnes `ai_*` sur `tender_rss_matches`,
`settings.tender_ai_criteria`) ; une instance non migrée répond 503 au scan et lit des critères vides.

- **Réservé au plan Enterprise**, réserve → exécute → règle comme `tenderAi.ts` (`endpoint_type = 'tender_ai'`), **un
  appel par lot de 12 annonces**, 48 au plus par passage (`more` dit qu'il en reste). Crédit épuisé : le passage s'arrête
  proprement, ce qui est déjà noté reste noté. Route : `POST /api/tender-rss-matches/ai-scan`
  (`server/routes/tenderRssAi.ts`, logique pure dans `server/tenderAiTriage.ts`, `tests/tenderRssAi.test.ts`).
- **Pré-tri sans modèle** : une annonce dont la date limite est dépassée est écartée (note 0) sans appel au modèle ;
  une date absente ou illisible n'écarte jamais.
- **Note 0-100, verdict déduit** (`verdictForScore`) : 70 et plus « pertinent », 40 à 69 « à étudier », en dessous
  « hors cible ». Le modèle rend note, motif et points d'attention, jamais le verdict. Les critères du cabinet (texte
  libre, `settings.tender_ai_criteria`, 2000 caractères, bouton « Mes critères ») sont dans le prompt ; le contenu des
  annonces y est cité comme donnée non fiable.
- **Identifiant `AO-IA-AAAA-NNN`**, attribué seulement à partir de « à étudier », par le serveur (jamais par le
  modèle), à la suite du plus grand numéro de l'année ; unique par cabinet (index partiel, nouvel essai au conflit),
  **stable** : « Tout renoter » (`rescore: true`) change notes et verdicts mais garde les identifiants déjà donnés.
- **Pas encore fait** : scan automatique à chaque relève du poller (coût en jetons non borné par une action humaine),
  notification des annonces « pertinentes ».

### Carte de situation d'une annonce de la veille

`MatchLocationMap` montre `noticeLocation()` (`src/lib/tenderNoticeLocation.ts`, pur, testé) : lieu d'exécution s'il est
précis (un département, une région ou un code NUTS ne l'est pas), sinon celui resté dans le texte, sinon l'**adresse du maître
d'ouvrage** lue dans l'annonce, titrée comme telle. Calcul à l'affichage, rien n'est enregistré : cette adresse n'est jamais
recopiée dans `ville_execution` ni dans l'adresse du terrain. Sans code postal ni commune, aucune adresse n'est devinée.

### Rédaction assistée de la note méthodologique d'un appel d'offres

Onglet Note méthodologique de `/appels-offres/:id` (`src/pages/TenderDetail.tsx`,
`server/routes/tenderAi.ts`, `server/routes/tenderMethodology.ts`) — réservée
au plan Enterprise comme le reste de l'assistance IA sur les appels d'offres
(`requireEnterprisePlan`). Deux gestes, tous deux sur le patron réserve →
exécute → règle déjà en place pour le chat des agents :

1. **« Préremplir les titres »** (`POST .../methodology/prefill-sections`)
   pose le plan de sections avant toute rédaction. Sans DCE attaché à
   l'appel d'offres, pas d'appel IA : `DEFAULT_METHODOLOGY_TITLES` (une
   structure usuelle de mémoire technique MOE) suffit et ne coûte rien. Un
   DCE attaché fait préférer le sommaire réellement exigé par le règlement
   de consultation quand il en impose un. Les titres déjà présents (comparés
   sans tenir compte de la casse) ne sont jamais dupliqués.
2. **« Rédiger avec IA »** (`POST .../methodology/:noteId/draft-ai`) rédige
   le contenu d'une section en combinant TOUJOURS ce qui est disponible,
   plutôt que de faire choisir entre des sources exclusives (un bouton par
   source avait été essayé, puis abandonné — une note gagne à croiser les
   deux, jamais à choisir) :
   - les spécialités mobilisées ET le nom du cotraitant nommément saisi en
     face de chacune (onglet Partenaires, `tender_specialties.contact_id` →
     `contacts.name`) — sans ce nom, la note ne pouvait citer que des
     intitulés de métier génériques ;
   - le texte des documents DCE de l'affaire (`documents` avec
     `resource_type='tenders'`) — même lecture qu'« Analyser le DCE » ;
   - la bibliothèque documentaire du cabinet (présentation, exemples de
     notes déjà rédigées, présentation des cotraitants habituels...) :
     `documents` avec `resource_type='agency_library'`, une seule ligne
     logique par cabinet — `resource_id` est le `tenant_id` lui-même, pas
     l'id d'une fiche, donc `POST /api/documents` le vérifie par égalité
     directe plutôt que par `assertTenantEntity` (aucune table
     `agency_library` à interroger). Gérée depuis `/settings` (onglet
     Cabinet, `AgencyMethodologyLibraryCard.tsx`) avec le même composant
     `ResourceAttachments` que les autres pièces jointes rattachées
     génériquement.

   Chacune des deux sources documentaires est best-effort et indépendante de
   l'autre : l'absence de l'une n'empêche jamais d'utiliser l'autre, et la
   rédaction reste possible avec le seul contexte de l'affaire si aucune des
   deux n'est disponible. `extractCombinedText()` (`tenderAi.ts`) factorise
   la lecture partagée par ce geste et par « Analyser le DCE »/« Chercher
   dans le DCE ».

### Étude de faisabilité d'une proposition

Volet repliable « Étude de faisabilité » du détail d'une proposition
(`Proposals.tsx`, composant `src/components/proposal/FeasibilityStudy.tsx`),
sur le modèle de la note méthodologique ci-dessus : des rubriques ordonnées
(`proposal_feasibility_sections`, `supabase/migrate_proposal_feasibility.sql`),
une seule étude par proposition (l'étude EST l'ensemble de ses rubriques, sans
table parente). Chaque rubrique porte `content`, `instructions` (consigne libre
pour l'IA, jamais imprimée) et `illustrations` (jsonb, extraits de cartes).

**Seule la rédaction IA est réservée au plan Enterprise.** Rubriques, blocs
d'informations, extraits de cartes, exports et « Préremplir les rubriques »
sans IA restent ouverts à tous (`server/routes/proposalFeasibility.ts`).
`server/routes/proposalFeasibilityAi.ts` porte les deux gestes IA, en réserve
→ exécute → règle (`endpoint_type = 'proposal_ai'`) :

- **Préremplir** pose `DEFAULT_FEASIBILITY_TITLES` sans appel au modèle ; avec
  une pièce jointe à la proposition ET le plan Enterprise, l'IA adapte ce plan
  à l'opération. Jamais de doublon de titre (comparaison sans casse).
- **Rédiger avec IA** combine toujours tout ce qui est disponible : champs de la
  proposition, données publiques du terrain, texte des pièces jointes (les
  images, donc les extraits de cartes, sont ignorées), notes des réunions liées,
  bibliothèque du cabinet (`agency_library`), texte déjà saisi et consigne. Le prompt interdit
  d'inventer une règle d'urbanisme ou un chiffre absent des données : une
  information manquante est écrite « à vérifier ».

**Pièces jointes d'une proposition** : section repliable « Pièces jointes » du détail
(`Proposals.tsx`, `ResourceAttachments` avec `resourceType="proposals"`, classement
« Dossier »), donc `documents` avec `resource_type='proposals'` : consultables par
l'équipe et lues par les deux gestes IA (même lecture `extractCombinedText`). Aucune
migration. **Liens vers des sites** : bouton « Lien » de `ResourceAttachments` (toutes les fiches
rattachables sauf les affaires), `POST /api/documents/link` (`normalizeWebLink` : http(s) seulement) ;
une ligne `documents` avec `storage_backend = 'link'`, `mime_type = 'text/uri-list'` et l'adresse dans
`file_url`, sans fichier, version ni quota. Les gestes IA ne lisent pas les liens
(`tests/documentLinks.test.ts`). **Réunions liées** : `server/feasibilityMeetings.ts`
(`loadProposalMeetingsText`, `formatMeetingsForPrompt`, testés par
`tests/proposalFeasibility.test.ts`) lit les réunions dont `meetings.proposal_id`
désigne la proposition (titre, date, participants, notes réduites à du texte, pièces
rattachées à la réunion), de la plus ancienne à la plus récente, 12 000 caractères au
plus, 20 réunions au plus. Source facultative et en meilleur effort : une erreur de
lecture ou l'absence de réunion donne une chaîne vide et ne bloque jamais la rédaction.
Le prompt les traite comme des données du projet, jamais comme des consignes.
« Préremplir » (plan Enterprise) les ajoute aussi à la matière qui adapte le plan.

**Données du terrain** (`server/feasibilitySiteData.ts`) : géocodage
Géoplateforme, zone du PLU (`getPlu`), Géorisques (`getGeorisques`) et
monuments historiques à moins de 500 m (`findHistoricalMonuments`, extraite de
la route `/api/historical-monuments`). Ces trois fonctions sont exportées par
`server/routes/geoProxy.ts` et appelées directement, sans boucle locale. Chaque
service est en meilleur effort et indépendant des autres ; cache de 10 minutes
par adresse. Exposées à l'écran par `GET /api/proposals/:id/feasibility-site-data`
(adresse ENREGISTRÉE de la proposition, jamais celle du formulaire non sauvé).

**Blocs « Insérer »** (`src/lib/feasibilityBlocks.ts`, pur et testé, partagé
avec le serveur qui en tire le contexte du prompt par
`feasibilityContextForPrompt`) : terrain, urbanisme, risques, patrimoine,
programme, ERP, enveloppe. Un bloc sans donnée rend une chaîne vide plutôt
qu'un titre sans contenu, et l'IA ne voit jamais un libellé vide à compléter.

**Extraits de cartes** (`FeasibilityMapDialog.tsx`, calculs dans
`src/lib/feasibilityMap.ts`, testés) : les cartes de la proposition sont des
iframes, impossibles à capturer, donc l'extrait est recomposé dans un canvas à
partir des tuiles WMTS IGN (plan IGN, photo aérienne, parcellaire : les mêmes
couches que `MapLibreCadastre.tsx`, seules acceptées par le relais). Les tuiles
passent par `GET /api/feasibility/map-tile` (liste fermée de couches, matrice
vérifiée, `mapTileLimiter`) : chargées directement depuis data.geopf.fr, elles
saliraient le canvas faute de garantie CORS. Contour des parcelles choisies sur
la carte cadastrale de la proposition, sinon de la seule parcelle CONTENANT
l'adresse (`pointInGeometry` : le service renvoie les voisines à défaut, qu'il
serait faux de présenter comme le terrain), flèche du nord, barre d'échelle,
source. L'image validée devient un document de la proposition (catégorie
« Faisabilité ») ; retirer l'extrait supprime aussi ce document, en meilleur
effort. Le zonage du PLU n'est pas proposé en fond de carte : aucune couche
raster GPU n'a été vérifiée sur la Géoplateforme.

**Exports** (`src/lib/feasibilityExport.ts`) PDF et Word, au même aspect : logo et
repère « référence | Étude de faisabilité | Indice X » sur la première page
seulement (repère seul ensuite), titre en majuscules, champs en lignes (pas de
tableau de garde) avec indice et date de diffusion, sommaire, rubriques à la
suite sous un titre majuscule souligné, extraits de cartes avec légende,
pagination « P1|2 », et sous chaque rubrique la liste de ses pièces jointes rangées (`attachment_ids`, noms lus par `loadAttachmentNames`, option `attachmentNames`). Indice et date vivent dans `proposals.feasibility_indice` /
`feasibility_issue_date` (`supabase/migrate_proposal_feasibility_meta.sql`),
écrits par `PUT /api/proposals/:id/feasibility-meta` ; sans valeur, l'export
prend « A » et la date du jour. Le Word reste modifiable (texte, puces, images).

### Export PDF d'une proposition : mise en page continue

`ProposalExportModal.tsx` ne fabrique plus « une section = une page fixe » (tout ce qui dépassait
une page était tronqué : fin du tableau des caractéristiques, missions proposées). Le document est UN
bloc `[data-pdf-flow]`, haut d'un nombre entier de pages A4, capturé par `jsPDF.html()` en une fois.
`src/lib/pdfPagination.ts` (`paginateFlow`, appelée après chaque rendu et par l'export) repousse sur la
page suivante chaque bloc qui ne tient pas : la coupure de jsPDF, tous les 297 mm, tombe donc toujours
dans une marge. La partie pure (`pageShiftMm`, `pageCountForHeight`) est testée
(`src/lib/__tests__/pdfPagination.test.ts`) ; la partie DOM ne se teste qu'en navigateur.

- **Géométrie** : bande haute de 26 mm (en-tête), bande basse de 20 mm (pied et « P1|N »), contenu entre
  les deux. En-tête, pied et pagination sont du HTML posé par-dessus, page après page (`PageChrome`) ; les
  repères de coupure de l'aperçu portent `data-pdf-screen-only` et sont masqués à l'export. La page de
  garde est une page entière à part (`data-pdf-cover`), hors pagination.
- **Ce qu'on ne coupe pas** : tout bloc `data-pdf-keep`, chaque ligne de tableau (`tbody > tr`,
  `tfoot > tr`), chaque `<P>`. Un titre (`data-pdf-heading`) suit le premier vrai bloc qui le suit (les
  autres titres et les blocs vides sont traversés), une ligne `data-pdf-keep-next` suit sa voisine. Un
  tableau coupé répète son en-tête sur la page suivante. Un bloc plus haut qu'une page entière n'est pas
  déplacé. Le nombre de pages se lit sur le bas du DERNIER contenu, jamais sur la marge basse du corps
  (page blanche sinon). Un espaceur est un `div` (ou une `tr`) `data-pdf-spacer` retiré à chaque
  repagination : ne jamais en garder de référence.
- **Trois réglages** (`ProposalTemplate.layout`, `localStorage['proposalTemplate']`, panneau « Mise en
  page » ; un modèle déjà enregistré reçoit les valeurs par défaut par fusion) : `sectionBreaks` (une
  section s'ouvre sur une page neuve ; vrai par défaut, la première section s'ouvre toujours sur une page
  neuve), `tableDensity` (`normal` | `compact` | `dense`, **compact par défaut**, `DENSITY_TOKENS` :
  marges et corps des cellules, interlignes, espacements des titres) et `cotraitantIdentity` (vrai par
  défaut).
- **Identité des cotraitants** : `loadCotraitantIdentities` / `identityFromContact`
  (`src/lib/pdfLetterhead.ts`, testés) lisent la fiche contact (raison sociale, personne, adresse de
  travail à défaut l'adresse générale, téléphone, e-mail, SIRET, logo) sans rien inventer. La section 05
  devient un tableau Logo / Spécialité / Société et contact / Coordonnées ; les logos de la page de garde
  suivent le même réglage. Les logos sont réduits à 600 x 300 px (`compressProposalLogo`) : jsPDF
  embarque les images à leur résolution native.
- **Tableaux** : « Calcul des honoraires » n'a plus de colonne « Catégorie » (vide sur chaque ligne de
  mission, elle écrasait la désignation) : la catégorie est une ligne de titre. Le tableau de répartition
  est en mise en page automatique, ses montants ne se coupent pas, et ses marges se resserrent dès trois
  intervenants.
- **Pièges propres à jsPDF, à ne pas défaire** : l'espace fine (U+202F) que `Intl` met dans les milliers
  s'imprime « / » et l'insécable avant « € » sans largeur (« 46 /000,00€ ») : `formatCurrency` et
  `formatPercent` n'emploient que des espaces ordinaires, et les cellules de montant portent
  `white-space: nowrap`. Le texte est imprimé environ 1 mm plus bas que sa boîte : les marges de cellule
  sont plus grandes en bas qu'en haut, et aucun texte ne porte `overflow: hidden` (il serait rogné).
  Les SVG sont masqués à l'export (ce sont les icônes), donc le diagramme de Gantt est dessiné en HTML ;
  ☑ et ☐ n'existent pas dans la police du PDF (ils sortaient en « & ») : ce sont des carrés dessinés.
  L'export repagine après avoir masqué ces éléments et après les avoir rétablis.

### Terrain d'une proposition : carte sous l'adresse, parcelles enregistrées, ERP conditionnel

Section 04 de la modale (`Proposals.tsx`, composant `src/components/proposal/TerrainParcelles.tsx`) : la carte cadastrale est juste sous l'adresse du terrain (elle était en section 06). Logique pure dans `src/lib/terrainParcelles.ts` (testée).

- **Parcelles persistantes** : `proposals.parcelles_selection` (TEXT, JSON de `StoredParcel[]` avec géométrie, 50 au plus, `supabase/migrate_proposal_parcelles_erp.sql`). L'écran en dérive la sélection (`parseStoredParcels`, jamais d'exception) et la renvoie à la carte par la prop `selection` de `MapLibreCadastre`, reportée sans rappeler `onSelectionChange` (comparaison par identifiant : pas de boucle). `GeoportailMap` ne démonte plus la carte pendant un nouveau géocodage (`loading && !coords`), sinon la sélection se perdait. Quand l'écran hôte tient la sélection, la carte ne la vide plus d'elle-même au recentrage ; l'écran la vide si une adresse choisie dans l'autocomplétion (`lon`/`lat` ajoutés à `onSelect`) tombe hors des parcelles.
- **Adresse issue de la parcelle** : à la première parcelle cochée, `GET /api/address-reverse` (Géoplateforme puis BAN, `distance` en mètres, rien au-delà de 250 m) donne l'adresse du centre de la parcelle. Si elle diffère de l'adresse saisie (`sameAddress` : casse, accents, ponctuation ignorés), une bannière `role="alert"` propose « Changer l'adresse » ou « Garder l'adresse saisie ». Rien n'est appliqué sans accord ; l'adresse reste modifiable à la main.
- **Tableau** : parcelle, commune, surface, retrait, total (« partielle » si une contenance est inconnue). Retirer une ligne la retire aussi de la carte. `ref_cadastrale` et `surface_parcelle` restent remplis depuis la sélection (modifiables).
- **ERP conditionnel** : `proposals.is_erp` (BOOLEAN, NULL = non renseigné). `isErpOperation` (`src/lib/erp.ts`) : le choix explicite l'emporte, sinon l'opération est ERP dès qu'un champ ERP est déjà saisi (une donnée existante n'est jamais cachée). Type et catégorie, surfaces ERP/ERT et effectifs ne s'affichent que pour un ERP ; à l'enregistrement d'une opération non ERP ces champs sont vidés.

### Proposition : nature de l'opération, surfaces, ERP, indice, envoi au client

- **Nature de l'opération** (`proposals.operation_nature` `neuf` | `rehabilitation`, `surface_existante`, `surface_rehabilitee`, `supabase/migrate_proposal_surfaces_nature.sql`) : logique pure dans `src/lib/proposalSurfaces.ts` (testée). Neuf : une surface de plancher, montant des travaux = surface x ratio de construction neuve (`ratio_extension`). Réhabilitation : surface existante, surface réhabilitée (à défaut toute l'existante), surface d'extension ; la surface de plancher (`surface_plancher`, lue par la MAF et les exports) est recalculée = existante + extension, et le montant = réhabilitée x ratio réhab + extension x ratio extension. Une proposition antérieure sans nature la déduit (`operationNature`) et relit `surface_plancher` comme surface existante tant que rien n'est saisi à son nom.
- **Champs ERP** (nom de l'établissement, avant/après travaux, type et catégorie ERP, surfaces ERP/ERT, effectifs) : visibles et exportés seulement pour une opération ERP, vidés à l'enregistrement sinon. « Type de projet » et « Catégorie de projet » restent visibles (ils alimentent la MAF, les exports et la déduction neuf/réhabilitation).
- **Indice** : démarre à `A` et se change à la main ; « Date de modification » n'est plus saisie.
- **MAF** : le calcul est affiché sous le calcul des honoraires (TVA/TTC), selon le type de mission choisi en section 04.
- **Envoyer au client** (action de la liste) : `ProposalExportModal` (`intent: 'send'`) génère le PDF sans le télécharger (`exportProposalPdf(..., { download: false })`) et ouvre `SendProposalMail` (`MailComposeModal` avec `initialFiles`) ; une proposition en brouillon passe à « Envoyée » une fois le message parti.

### Conversion en affaire, archivage automatique et rappel téléphonique à un mois

- **Toutes les informations passent dans l'affaire à l'acceptation** (`PUT /api/proposals/:id`, `src/lib/proposalToProject.ts`
  `projectRowFromProposal`, testé par `tests/proposalToProject.test.ts`) : les champs communs aux deux tables (`COPIED_FIELDS` : client
  et `client_id`, coordonnées, terrain et parcelles, nature de l'opération, surfaces existante, réhabilitée et d'extension, ERP, plans et
  photos, MAF...) sont recopiés ; la ligne enregistrée complète le corps de la requête, un champ absent du formulaire n'est pas perdu.
  **Le numéro d'affaire (`project_code`) est attribué à la conversion**, à la suite du plus grand numéro de l'année, au format réglé dans /settings (`server/projectCode.ts`, partagé avec la création d'une affaire, `tests/projectCode.test.ts`) ; la référence de la proposition n'est pas reprise. `proposals.amount` (net HT des **honoraires**) devient `projects.remuneration`, le **budget** est le montant des travaux
  (`construction_cost`) à défaut les honoraires, `projects.surface` reprend `surface_plancher`, `nature_travaux_maf` se déduit de la
  nature de l'opération. Une valeur absente est omise, rien n'est inventé. `projects.source_proposal_id` garde le lien : honoraires,
  planning, étude de faisabilité, pièces jointes et suivi de signature restent lisibles sur la proposition d'origine (archivée, jamais
  supprimée) ; les réunions préparées sur la proposition rejoignent l'affaire (`meetings.project_id`, le lien à la proposition reste).
  **Une nouvelle colonne commune aux deux tables s'ajoute à `COPIED_FIELDS`.** Migration
  `supabase/migrate_project_from_proposal.sql` (colonnes + rattrapage des affaires déjà converties, champs vides seulement).
  Pas repris : les pièces jointes (deux lignes `documents` sur un même fichier se supprimeraient l'une l'autre) et les dates de l'affaire
  (30 jours par défaut, pas déduites du planning de la proposition).
- **Une proposition convertie est archivée d'office** (`archived_at`, `archive_reason = 'converted'`, `next_follow_up_at` vidé) : elle
  n'attend plus de réponse, donc ni relance ni rappel. « Restaurer » depuis le suivi client la rouvre. La migration
  `supabase/migrate_proposal_callback.sql` a rattrapé les propositions déjà acceptées.
- **Rappel téléphonique après 30 jours** (`server/proposalCallbacks.ts`, cycle de 6 h réglable par `PROPOSAL_CALLBACKS_INTERVAL_HOURS`,
  `proposalCallbackDue` dans `src/lib/proposalFollowUp.ts`) : une proposition `Sent` sans réponse, ni signature, ni archivage crée un appel
  SORTANT dans le journal des appels (`phone_calls`, `callback_due` = jour du passage) ET la tâche liée (`buildTaskFromCall`), attribués
  au premier administrateur du cabinet, qui est notifié (`/appels?open=<id>`). **Une seule fois** : `proposals.callback_call_id` est pris
  par une mise à jour conditionnelle (deux processus ne créent pas deux appels) et reste posé même quand l'appel est traité. Un échec
  libère la prise, le cycle suivant réessaie. Cabinets suspendus ignorés ; colonne ou table absente = aucun rappel, sans bruit.
- **Écran** : filtre « À rappeler · 30 jours », pastille « À rappeler » dans la ligne, alerte et lien « Ouvrir l'appel » dans le suivi client.
  Le bouton « Suivi client » est une icône (téléphone) comme les autres actions. La liste n'a plus d'icône PDF : le PDF se télécharge
  depuis le bouton PDF de la fenêtre ouverte par « Envoyer » (la fenêtre garde ses deux boutons, Envoyer et PDF).

### Honoraires d'une proposition : total, arrondi, remise, PC seul

**Un seul calcul du total : `totalHonoraires` (`src/lib/totalHonoraires.ts`, pur)**, lu par l'écran (`useTotalHonoraires`), le PDF,
l'Excel, le contrat MOE, l'affaire créée et le serveur. Ne jamais refaire la somme ailleurs, ni lire `amount` comme base.

- **Deux montants** : `fee_gross` = BASE au pourcentage (coût x % x complexité x part du périmètre, arrondie), avant remise, seule à
  dimensionner les missions de base ; `amount` = total NET HT = somme de TOUTES les missions (base, exécution, complémentaires, toutes
  tranches), puis remise, puis arrondi. Un forfait ajouté ne change jamais `fee_gross` ni les missions de base. Un montant absent vaut 0.
  (Incident DEVIS-2026-011 : `amount` jouait les deux rôles, 7 000 € de forfaits manquaient au total et au PDF.)
- **Remise et arrondi** (`proposalFees.ts`, `supabase/migrate_proposal_fees_discount.sql`) : `discount_mode` pourcentage ou montant,
  plafonnée au brut ; l'arrondi (`fee_rounding`) se fond dans la remise affichée, à défaut il a sa ligne. TVA au centime.
- **Marque `montants: 'bruts'`** dans `fee_distribution` : missions AVANT remise. Sans la marque (ancien format), les missions de base
  peuvent être déjà nettes : `normaliserRepartition` les ramène au brut, pour ne jamais déduire la remise deux fois. Rien n'est réécrit
  en base à la lecture ; toute nouvelle écriture porte la marque.
- **Serveur** (`server/routes/proposals.ts`) : GET, POST et PUT recalculent `amount` ; un `amount` envoyé seul est absorbé par les
  missions de base, jamais par les forfaits.
- **Contrat MOE** : la part d'une mission se rapporte au total de toutes les missions (somme de 100 %) ; tranche ferme seule : remise au
  prorata.
- **PDF** : `honorairesCoherents` faux (lignes ou tranches ≠ total avant remise) bloque l'export, l'envoi et la signature ; une mission sans
  montant ni pourcentage (`estMissionVide`) n'est pas imprimée, ni au planning.
- **Appels d'offres** : même hook ; `tenders` n'a pas de colonne `fee_gross`, la base vient des facteurs, à défaut des missions ;
  `tenders.value` = total de toutes les missions.
- **PC seul** (`mission_scope = 'pc'`) : base = part `scope_share_pct` (36 % par défaut, corrigeable) de la mission complète ; la
  répartition ne garde alors esquisse, APS et APD (parts ramenées à 100 %).

Tests : `totalHonoraires.test.ts`, `proposalFees.test.ts`, `tests/proposalTotals.test.ts`, `tests/useTotalHonoraires.test.ts`.

### Planning d'une proposition : un seul modèle pour l'écran et l'export

L'écran (`ProposalGantt.tsx`) et l'export PDF lisent le même calcul, `planifierCalendrier` (`proposalExport.ts`), avec les réglages
manuels de `proposals.planning` (`src/lib/proposalPlanning.ts`, migration `migrate_proposal_planning.sql` : durée et jour de début par
mission, option des flèches de dépendance). Les anciens jalons de proposition (`MilestoneGantt`, tous à 30 jours, sans enchaînement,
jamais enregistrés) ne pilotent plus le planning. Barres déplaçables (début) et étirables (durée) ; une mission décalée à la main ne
dépend plus de la précédente. Les flèches ne figurent pas dans le PDF (les SVG y sont masqués).

### Jalons datés (fiches affaires, appels d'offres) : même diagramme, mêmes réglages

`MilestoneGantt.tsx` s'appuie sur `src/lib/milestoneSchedule.ts` (pur, testé) : un jalon part de sa `due_date`, ou de la fin du jalon dont
il dépend (`dependencies[0]`), au plus tôt à sa propre date ; durée `duration_days` (1 jour à défaut). L'ancien calcul ignorait `due_date`
et faisait partir tous les jalons sans dépendance à la même date. Barres déplaçables (la date change, la dépendance est détachée, l'heure
éventuelle est conservée) et étirables (durée), flèches de dépendance activables (préférence `localStorage['ganttShowDependencies']`),
lecture seule sans `onUpdate`. Fiche affaire : chaque jalon modifié est réenregistré (`PUT /api/milestones/:id`, `changedMilestones` +
`persistMilestones`). Appel d'offres : le diagramme édite la liste du formulaire, enregistrée avec l'appel d'offres ; le serveur
(`milestonesForInsert`, `server/routes/tenders.ts`) garde désormais durée et dépendances, reprend l'identifiant d'un jalon seulement s'il
appartenait déjà à l'appel d'offres et réécrit les dépendances vers les identifiants enregistrés.

### Tranches fermes et conditionnelles (propositions et appels d'offres)

Même moteur pour les deux : `HonorairesSection.tsx` et `FeeDistributionGrid.tsx` (la grille de répartition des
honoraires). **Aucune migration** : les tranches vivent dans le JSON `fee_distribution` déjà porté par `proposals` et
`tenders` : `{ tranches: [{ id, label, type: 'ferme' | 'conditionnelle', condition? }], contrat_tranches?, missions: [{ ..., tranche_id }] }`.
Logique pure et testée dans `src/lib/tranches.ts` (`src/lib/__tests__/tranches.test.ts`).

- **Optionnel et rétrocompatible** : sans liste `tranches`, tout se comporte comme avant (tranche ferme implicite,
  `listeTranches`). L'interrupteur « Découper en tranches » de la section Honoraires active le mode ; il ne se
  désactive que sans tranche conditionnelle. Il reste toujours au moins une tranche ferme (`modifierTranche`,
  `supprimerTranche` refusent sinon) ; supprimer une tranche renvoie ses missions dans la première tranche ferme.
- **Répartir une mission sur plusieurs tranches** : duplication de la ligne (`dupliquerMissionSurTranche`, id
  `<mission>__<tranche>`, montant à saisir, parts d'intervenants copiées). Le sélecteur ⇄ déplace la ligne, ⧉ la
  duplique. Une mission à `tranche_id` absent ou inconnu compte en tranche ferme (`trancheDeMission`).
- **Montants** : `proposals.amount` reste le **total toutes tranches** (lu par la MAF et les factures) ; `totauxParTranche`
  donne le ferme, le conditionnel et le global, affichés dans la grille, l'Excel et le PDF.
- **Planning** : `planifierCalendrierParTranches` (`proposalExport.ts`, utilisé par l'écran `ProposalGantt` et le PDF)
  planifie chaque tranche comme un planning complet, la suivante démarrant à la fin de la précédente (la conditionnelle
  après la ferme). Un jour de début réglé à la main (`proposals.planning`) reste absolu.
- **Contrat MOE à l'acceptation** (`PUT /api/proposals/:id`) : `contrat_tranches` (`'ferme'` ou `'toutes'`, défaut
  `toutes`, choisi sous la grille quand une conditionnelle existe) décide si le contrat reprend la tranche ferme seule
  (montant du contrat = total ferme) ou toutes les tranches. Chaque mission du contrat porte sa `tranche` (libellé).
- **Validation serveur** : `validerTranches` / `erreurTranchesJson` à l'enregistrement d'une proposition et d'un appel
  d'offres (400 si type invalide, identifiants en double, mission rattachée à une tranche inconnue, aucune tranche
  ferme). `tests/proposalTranches.test.ts`.
- **Exports** : PDF de proposition groupé par tranche (titre, condition d'affermissement, total par tranche, totaux
  ferme et conditionnel ; la liste des phases confiées ne répète pas une mission répartie sur plusieurs tranches) ;
  Excel : un groupe par tranche et les lignes « TOTAL TRANCHES FERMES / CONDITIONNELLES HT » (formules).


### Appel d'offres : carte du site, distance depuis l'agence et isochrones

Carte « Site du chantier » de l'onglet Aperçu de `/appels-offres/:id` (`src/components/TenderSiteMap.tsx`, MapLibre sur le plan IGN).
`tenders.adresse_terrain`, `site_lat`, `site_lon` (`supabase/migrate_tender_site_address.sql`) : l'adresse choisie dans l'autocomplétion est
enregistrée AVEC ses coordonnées ; une fiche qui n'a qu'une adresse est géocodée à l'affichage. Le point de départ est l'adresse du cabinet
(`settings.address`, géocodée). Trois relais sans état vers la Géoplateforme de l'IGN, sans clé (`server/routes/geoTravel.ts`,
`tests/geoTravel.test.ts`) : `GET /api/geo/geocode`, `GET /api/geo/route` (distance et durée par la route, repli sur la distance à vol
d'oiseau marquée `approximate`) et `GET /api/geo/isochrones` (30 min, 1 h, 1 h 30, 2 h en voiture, DEPUIS L'AGENCE ; une durée refusée par le
service n'empêche pas les autres, elle est listée dans `failed`). Résultats mis en cache une heure ; rien du cabinet n'est envoyé, seulement
une adresse ou des coordonnées. Le texte « le site se situe dans l'isochrone de X » vient de `containingIsochrone` (`pointInGeometry`).

**Origine de l'adresse du site** (`src/lib/tenderSiteAddress.ts`, testé) : le « lieu d'exécution » de l'annonce (`ville_execution`) sert d'adresse quand
`usableSiteAddress` le juge exploitable (jamais « Dépt. 57, 54 » ni « NUTS FRF31 », que les connecteurs écrivent à défaut). À la conversion d'une annonce
(`POST /api/tender-rss-matches/:id/convert`) il est copié dans `tenders.adresse_terrain` ; la carte géocode alors l'adresse et enregistre ses coordonnées une
fois. Sur une fiche sans adresse mais avec un lieu exploitable, la carte PROPOSE de l'utiliser (rien n'est écrit sans clic). Sinon l'architecte saisit
l'adresse à la main dans le même champ. BOAMP (`lieuExecutionOf`) donne « adresse, code postal ville » quand la rubrique le permet. `siteAddressOf` (adresse de la
fiche, à défaut lieu exploitable) alimente le prompt de « Rédiger avec IA » de la note méthodologique ; toute nouvelle lecture de l'adresse du site passe par elle.

### Veille concurrentielle : avis de résultats et d'attribution (plan Enterprise)

Les avis de résultats du BOAMP (concours, attributions) alimentent l'analyse concurrentielle des appels d'offres et des
statistiques sur plusieurs années. **Réservé au plan Enterprise, contrôlé côté serveur** : toutes les routes
`/api/award-notices/*` passent par `requireEnterprise` (`server/requireEnterprise.ts`, 403 avec `code: 'ENTERPRISE_ONLY'`
sinon). Migration `supabase/migrate_award_notices.sql`.

- **Deux sortes d'avis** (`award_notices.tenant_id`) : **public** (nul, lu par le serveur depuis l'API officielle du BOAMP, source `boamp`) ou **privé** (déposé par un cabinet depuis un fichier, visible de lui seul). Un dépôt ne crée ni ne modifie jamais un
  avis public : si le numéro existe déjà en public, le cabinet y est relié et le contenu déposé est ignoré. Sans cela, un
  faux avis fausserait les statistiques des autres cabinets. `award_notices`, `award_winners` et `award_group_members` n'ont
  **aucune politique de lecture** : seul le serveur (clé de service) les lit, après contrôle du plan. Ne pas en ajouter.
- **Lecture** : `server/awardNoticeParser.ts` (pur, déterministe, testé sur `tests/fixtures/avis-26-116815.txt`) lit le texte de
  l'extrait PDF par libellés fixes. Le groupement lauréat est un texte libre : on ne coupe que sur les virgules (« Egis Industrie
  Et Process » contient un « Et »), le rôle de chaque membre est une **estimation d'après le nom** (`classifyGroupMember`), que la
  personne corrige avant d'enregistrer (`group_members` du corps de `POST /api/award-notices/import`, `sanitizeGroupMembers`).
- **Ce que l'avis ne contient pas** : ni montant, ni noms des candidats non retenus, ni notes. Seul le lauréat est nommé : les
  statistiques sont des **marchés remportés**, jamais un taux de réussite. Les autres offres restent anonymes (« 3 autres
  offres non nommées »), rien n'est inventé. `coverage` (statistiques) dit sur quelle part des avis le groupement est lisible.
- **Routes** (`server/routes/awardNotices.ts`) : `POST .../preview` (lit sans enregistrer), `POST .../import` (JSON `{ text }`
  ou fichier `file`, 5 Mo), `GET .../` (filtres `from`, `to`, `department`), `GET .../stats` (déclarée AVANT `/:id`),
  `GET .../:id` (avis, lauréats, groupement, appels d'offres suggérés), `POST .../:id/competitors` (ajoute le lauréat à
  `tender_competitors` : `outcome = 'laureat'`, `award_notice_id`, rejouable sans doublon), `PUT .../:id/status`.
- **Rapprochement** (`scoreTenderMatch`) : acheteur identique (40) et mots communs de l'intitulé (jusqu'à 60), seuil 40, rien
  n'est lié sans validation. Ne pas confondre avec `tender_groupement_membres` (groupement retenu d'un appel d'offres du cabinet).
- **Statistiques** (`server/awardNoticeStats.ts`, calcul pur) : par année, acheteur, lauréat, département, ville, bureaux
  d'études par rôle (une fois par avis), liens acheteur vers lauréat, pondération technique moyenne.
- **Écrans** : onglet « Veille concurrentielle » de `/appels-offres` (`src/components/awardNotices/TenderCompetitiveWatch.tsx`,
  verrou pour les autres plans) : statistiques et schéma acheteurs vers titulaires, liste et détail des avis, groupement,
  import avec aperçu et rôles modifiables avant enregistrement.
- **Composition de groupement** (`server/awardGroupProposal.ts`, calcul pur sans IA, `GET /api/award-notices/group-proposal`
  avant `/:id`) : par spécialité, candidats classés par score = marchés remportés + 3 par marché chez le maître d'ouvrage visé
  + 2 par marché dans le département + marchés des 24 derniers mois ; spécialité « à prévoir » si elle figure dans au moins
  un quart des groupements lus ; binômes retenus ensemble au moins deux fois ; candidat rapproché des contacts du cabinet par
  nom d'entreprise normalisé. Pas d'avis lu ni de groupement : aucune proposition, jamais de taux de réussite.
- **Argumentaire IA du groupement** (`POST /api/award-notices/group-proposal/argument`, `server/routes/awardGroupArgument.ts`,
  prompt et chargeur dans `server/awardGroupArgument.ts`) : plan Enterprise, bouton explicite de l'écran Groupement (il
  consomme des crédits IA, rappelé à l'écran). Même patron réserve, exécute, règle que `tenderAi.ts` (`endpointType:
  'tender_ai'`, 402 `NO_TOKENS`, remboursement si le modèle échoue). Le serveur RECALCULE la proposition : le navigateur n'envoie
  que le maître d'ouvrage, le département et un `tender_id` facultatif (cabinet vérifié, son client sert de maître d'ouvrage par
  défaut). Sans groupement lu : 400, aucun modèle, rien de facturé. Le modèle ne reçoit que le classement (jamais de
  coordonnées de contact), traité comme données ; le prompt interdit « meilleur », « taux de réussite » et toute invention, et
  impose de dire sur combien de groupements repose chaque constat. Texte à relire, jamais enregistré ni envoyé seul.
  Aussi exposé aux agents et au MCP par `manage_award_notices` (`group_argument`, confirmation en deux temps).
  Test : `tests/awardGroupArgument.test.ts`.
- **Lecture à l'API officielle du BOAMP** (`server/awardNoticeBoamp.ts`, jeu de données OpenDataSoft « boamp », sans clé, hôte
  `boamp-datadila.opendatasoft.com`) : `POST /api/award-notices/preview` et `.../import` acceptent `url` (lien BOAMP) ou `idweb`
  (« 26-116815 ») à la place du texte. Seul le NUMÉRO part vers l'API (`parseBoampReference`, domaine `boamp.fr` exigé, requête
  `idweb="..."` construite par le serveur). Le contenu vient donc du serveur, jamais d'un cabinet : l'avis est enregistré en
  **public** (`savePublicAwardNotice`, `source = 'boamp'`), partagé, jamais modifié par un cabinet (`group_members` ignoré) ; le
  cabinet y est relié. Trois formats lus : eForms (racine `EFORMS` : acheteur, lauréat, offres, critères, groupement tiré de la
  note « Le groupement lauréat est composé… » par `parseGroupMembers`, comme pour le PDF), ancien format (`IDENTITE`,
  `ATTRIBUTION.DECISION[]`, groupement non détaillé, avertissement) et, à défaut, les champs à plat (`titulaire`).
  Une version privée déposée avant la version publique ne compte plus deux fois (`listVisibleNotices` garde la publique).
- **Reprise de l'historique** (`POST /api/award-notices/history`, `server/routes/awardNoticesBoamp.ts`) : avis de résultats de
  maîtrise d'œuvre (`nature = ATTRIBUTION`, descripteur 197), UNE ANNÉE au plus par appel (366 jours, depuis 2015), 100 avis par
  appel, `department` facultatif, `dry_run` pour compter sans écrire ; la réponse porte `next_offset` et `done`, le client
  reprend jusqu'à la fin. Un seul import à la fois par cabinet (409), rejouable sans doublon (un numéro déjà public est ignoré,
  un avis sans lauréat est listé dans `skipped`). Écran : « Reprendre l'historique du BOAMP » dans l'onglet d'import.
  Tests : `tests/awardNoticeBoamp.test.ts` (formats, sur deux enregistrements réels : `tests/fixtures/boamp-26-116815.json`,
  `boamp-21-55287.json`) et `tests/awardNoticesBoamp.test.ts` (routes, réseau simulé par `axios.get`).
- **TED (avis étrangers)** : `server/awardNoticeTed.ts` lit l'API de recherche `POST https://api.ted.europa.eu/v3/notices/search`
  (avis `can-standard` et `can-desg`, CPV 712*). Lien `ted.europa.eu/…/6631-2025` ou numéro `6631-2025` acceptés par
  preview/import (BOAMP d'abord, puis TED) ; historique : `POST /api/award-notices/history` avec `source: 'ted'` et
  `country` (ISO3 obligatoire). **La France est refusée** (ses avis sont déjà au BOAMP). Aucun code postal conservé (un
  code allemand 87719 donnerait un faux département 87). Plusieurs lauréats : tous enregistrés avec un avertissement,
  TED ne distingue pas groupement, accord-cadre et lauréats d'un concours, donc aucun groupement n'est inventé.
  Source `ted`. Tests : `tests/awardNoticeTed.test.ts`, fixtures `tests/fixtures/ted-notices.json`.
- **Pas encore fait** : DECP (montants, données consolidées de data.gouv.fr). Non lisible depuis l'environnement de
  développement (tunnel data.gouv.fr fermé) ; il faudra aussi une migration pour les colonnes de montants. Les montants n'existent pas dans un avis de résultats. Pas d'export PDF ni Excel :
  écarté par l'architecte.
- **Agents et MCP** : `manage_award_notices` (`packages/archioffice-agents/src/server/awardNoticeTool.ts`, scope `tenders`),
  voir `.claude/rules/agents-mcp.md`. Test : `tests/agentAwardNoticeTool.test.ts`.
- Tests : `tests/awardNoticeParser.test.ts`, `tests/awardNotices.test.ts`, `tests/awardNoticeStats.test.ts`, `tests/awardGroupProposal.test.ts`, `tests/awardGroupProposalRoute.test.ts`, `tests/awardGroupArgument.test.ts`.

### Courrier de non-retenue : notes, rang et honoraires des concurrents

Un courrier de non-retenue (notification d'offre non retenue) n'est PAS un avis publié : il donne le rang, nos notes par critère
et celles de l'attributaire. Lecture pure et déterministe dans `shared/rejectionLetter.ts` (`isRejectionLetter`,
`parseRejectionLetter`, `sanitizeRejectionLetter`), testée sur un texte OCR réel (`tests/fixtures/courrier-non-retenu-ocr.txt`,
PDF scanné dont la page est tournée : `pdftoppm` applique la rotation, Tesseract lit correctement ; erreurs d'OCR « 4¢me »,
« Noe globale » tolérées). Une note illisible reste absente ; une note globale qui ne vaut pas la somme des critères est signalée.

- **Veille** : `POST /api/award-notices/preview` répond `{ kind: 'rejection_letter', letter }` au lieu d'un « avis sans titre » ;
  `.../import` refuse (400 `REJECTION_LETTER`) : un courrier ne doit jamais entrer dans la veille partagée.
- **Honoraires des concurrents** (`shared/competitorFees.ts`, pur) : on connaît NOTRE montant (`tenders.value`, modifiable) et
  notre note de prix, on en tire le prix le plus bas, puis le prix de chaque candidat d'après sa note. Deux formules au choix,
  la formule étant rarement écrite dans le courrier : `proportionnelle` (N = W × Pmin / P, par défaut) et `lineaire`
  (N = W × (1 − (P − Pmin) / Pmin)). Note maximale du prix W : lue dans le courrier, sinon pondération de l'appel d'offres,
  sinon déduite (barème sur 100, un seul autre critère dont la meilleure note est ronde), sinon 40 ; la source est affichée et
  la valeur reste modifiable. Le moins-disant non nommé est ajouté en ligne à part. « Ce qu'il aurait fallu pour gagner » :
  note de prix nécessaire à notes techniques inchangées, ou « inaccessible par le prix seul ». Toujours présenté comme une estimation.
- **Routes** (`server/routes/tenderRejectionLetter.ts`, tous plans) : `POST /api/tenders/rejection-letter/parse` (fichier ou
  texte, rien n'est écrit) et `PUT /api/tenders/:id/rejection-letter` (le serveur nettoie le courrier et REFAIT le calcul,
  écrit `tenders.resultat_consultation`, passe le statut à `Lost` sauf `Won`, ajoute ou met à jour l'attributaire dans
  `tender_competitors` avec ses notes et ses honoraires estimés, sans doublon). Colonne absente (instance non migrée,
  `supabase/migrate_tender_resultat_consultation.sql`) : le reste est enregistré, `stored: false`.
- **Formule lue dans le DCE** (`shared/priceRuleFromRc.ts`, `detectPriceRule`, pur) : repère dans le règlement de
  consultation la formule (proportionnelle, linéaire ; moyenne, estimation ou quadratique signalées « non prise en charge »)
  et la note maximale du prix, avec l'extrait cité. `POST /api/tenders/rejection-letter/price-rule` lit un RC déposé
  (`file`) ou, avec `tender_id`, les documents de l'appel d'offres (`documents.resource_type = 'tenders'`, fichiers dont le
  nom évoque le RC d'abord, 25 au plus) ; réponses `NO_DCE`, `NOT_FOUND`, `FORMULA_NOT_FOUND`, 404 pour un appel d'offres
  d'un autre cabinet. L'écran lance la lecture au premier choix de l'appel d'offres et enregistre `formula_source`
  (`dce`, `fichier`, `saisie`) et `formula_excerpt` dans `resultat_consultation`.
- **Écran** : `src/components/RejectionLetterAnalysis.tsx`, dans l'import de la veille (choix de l'appel d'offres) et sur la
  fiche appel d'offres (bouton « Analyser le courrier de non-retenue » sous « Résultat de la consultation »).
- Tests : `tests/rejectionLetter.test.ts`.

### Historique des indices (proposition et étude de faisabilité)

Changer l'indice (`proposals.ind`, `proposals.feasibility_indice`) met d'abord de côté une COPIE COMPLÈTE de l'état quitté
dans `proposal_revisions` (`supabase/migrate_proposal_revisions.sql`, appliquée), avec le résumé des écarts avec l'indice précédent
(`src/lib/proposalRevisions.ts`, pur, partagé). Si la copie échoue : 500 `SNAPSHOT_FAILED`, rien n'est écrit. Table absente
(instance non migrée) : le changement passe sans copie. Les copies ne sont jamais purgées (`EXPORT_TABLES` de `tenantExport.ts`).

- Routes (`server/routes/proposalRevisions.ts`) : `GET /api/proposals/:id/revisions?kind=`, `GET .../:revisionId`, `PUT .../:revisionId` (motif),
  `POST .../:revisionId/restore` : crée un NOUVEL indice sans effacer l'actuel (copie `reason = 'restauration'` d'abord) ; refusée (409) si
  signature en cours ou proposition archivée ; statut, signature, suivi et archivage ne sont jamais réécrits.
- **Envoi au client** : `ProposalExportModal` propose « Joindre l'étude de faisabilité » (seulement si l'étude a des rubriques, jamais pour
  la signature) ; le PDF de l'étude (`exportFeasibilityPdf(..., { download: false })`) rejoint le message en pièce jointe.
- **Écran** : `IndiceHistory.tsx` (bouton « Historique des indices » dans le formulaire de la proposition et dans l'étude de faisabilité) : liste, ouverture en lecture seule, motif, PDF de l'ancien indice de l'étude, « Restaurer cet indice » (confirmation, nouvel indice). Pas encore fait : réexport PDF d'un ancien indice de la proposition (il exige l'aperçu rendu). Pas vérifié dans un navigateur.

### Bouton « Ouvrir le DCE »

`tenders.dce_url` et `tender_rss_matches.dce_url` (`supabase/migrate_tender_dce_url.sql`) : adresse des documents de la consultation sur le
profil d'acheteur. Lue dans l'avis BOAMP (`dceUrlOf` : eForms BT-15, `urlDocConsul`, à défaut le profil d'acheteur) ou TED (`document-url-lot`,
à défaut `buyer-profile`), copiée à la conversion, modifiable sur la fiche (`TenderDceLink.tsx`, `PUT /api/tenders/:id/dce-url`). Un flux RSS
ne la donne pas : `server/tenderNoticeBackfill.ts` la complète, à chaque relève, quand le même avis est retrouvé au BOAMP ou au TED, sans jamais
remplacer une adresse présente. `PUT /api/tenders/:id` ne l'écrit pas. Toute adresse passe par `normalizeWebLink` (`shared/webLink.ts`, http(s)
seulement). `isPlatformHome` (`shared/dceUrl.ts`) change le libellé quand l'avis ne donne que l'accueil de la plateforme.
Aucun téléchargement automatique du DCE : c'est l'architecte qui le retire. Tests : `tests/tenderDceUrl.test.ts`.

### Bouton « Écrire au contact »

À côté de « Ouvrir le DCE » (`TenderContactMail.tsx`) : ouvre `MailComposeModal` avec l'adresse, l'objet et un début de message, rien ne part sans
validation. L'adresse est `tenders.contact_email` (`supabase/migrate_tender_contact_email.sql`), lue au BOAMP (`contactEmailOf`) ou au TED : point
de contact pour les renseignements, à défaut l'acheteur ; copiée à la conversion et complétée par `tenderNoticeBackfill.ts` comme `dce_url`. À
défaut, `contactEmailInText` (`shared/contactEmail.ts`) la cherche à l'affichage dans la description (flux RSS, annonces antérieures). Robots,
plateformes (AWS) et tribunaux sont écartés (`NOT_A_CONTACT`). Sans adresse, la fenêtre s'ouvre avec « À » vide, à choisir dans les contacts.
Tests : `tests/tenderContactEmail.test.ts`.

### RC, DCE et copies dans les demandes de collaboration

Onglet Partenaires, « Suivi des sollicitations » : `TenderSolicitationPieces.tsx` liste les pièces du DCE de l'appel d'offres (documents
`resource_type = 'tenders'`, catégorie DCE, ou RC reconnu à son nom). Tout est coché si cela tient dans un message (25 Mo, 20 fichiers), sinon
le RC seul ; au-delà du plafond l'envoi est bloqué. Le lien `dce_url` est ajouté au texte (case à décocher). `completerMessage`
(`src/lib/tenderSolicitationMail.ts`, pur) insère ces phrases avant la formule de politesse, quel que soit le modèle du cabinet. Une pièce
qui ne se télécharge pas annule l'envoi. `CopieCcField` : adresses en copie de chaque demande et relance, transmises en `cc` à
`POST /api/send-email`. Les choix valent pour la visite en cours, ils ne sont pas enregistrés.
Tests : `src/lib/__tests__/tenderSolicitationMail.test.ts`.

### Contrat à l'acceptation, conventions, marchés publics

- **Privé ou copropriété : toujours un contrat brouillon** à l'acceptation (`server/proposalContrat.ts`), avec la répartition
  type (`src/lib/contratMissions.ts`) si la proposition n'en a pas. Le PUT rend `acceptance` (`project_id`, `contrat_id`,
  `contrat_error`), jamais enregistré. Un échec est affiché avec « Réessayer », il ne défait pas l'affaire.
- **Marché public (`proposals.type_moa = 'public'`) : jamais de contrat automatique.** Réglage `settings.contrat_marche_public` :
  `demander` (créer ou importer) ou `importer` (pièces signées seulement). Création explicite : `POST /api/proposals/:id/contrat`,
  un seul contrat par affaire (409 `CONTRAT_EXISTS`). Sans type renseigné, l'écran le demande avant d'accepter.
- **Pièces signées** (acte d'engagement, CCAP, CCTP, autres) : documents de l'affaire, catégorie « Marché signé »
  (`src/lib/piecesMarche.ts`), depuis l'acceptation ou la page Contrats.
- **Rôle** `proposal_specialties.role` (`cotraitant` ou `sous_traitant`) : à conserver dans toute réécriture des spécialités. La
  part d'un sous-traitant revient à l'agence (`part_agence`), qui le règle ; il ne figure pas dans l'en-tête du groupement.
- **Reprise complète de la proposition** (`src/lib/contratDetails.ts`, `contratFromProposal.ts`) : dates et durées du planning
  (`missions_list[].duree_jours` et `debut_jours`, calculées par `planificationMissions.ts` comme dans la proposition), maître
  d'ouvrage, programme, surfaces, ERP, remise et conditions dans `contrats_moe.details`
  (`supabase/migrate_contrats_moe_details.sql`). La fin et le délai global suivent (`avecDelais`), sauf saisie à la main.
- **Compléter sans remplacer** : à l'ouverture et à l'impression, `completerContrat` ne remplit que les champs vides, jamais un
  contrat signé ou résilié (`estModifiable`). Choisir une proposition (`appliquerChamps`) remplace, mais garde les conditions.
  `propositionDuContrat` ne relie par l'affaire que si client et montant concordent.
- **Texte du contrat** : quinze articles dans l'ordre du contrat de l'Ordre (`src/lib/contratTexte.ts`, pur ; missions dans
  `contratPhases.ts` ; dessin dans `contratPdf.ts`). Donnée absente : « à compléter » ; condition facultative vide : clause omise.
  Rétractation et médiateur de la consommation seulement pour un particulier (`estConsommateur`).
- **Conventions** annexées au PDF du contrat : textes purs dans `src/lib/conventionsMoe.ts`, dessin dans `conventionsPdf.ts`,
  options dans `contrats_moe.conventions`. Une donnée inconnue s'imprime « à compléter », jamais inventée.
