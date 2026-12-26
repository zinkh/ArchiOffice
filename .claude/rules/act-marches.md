---
paths:
  - "src/components/act/**"
  - "src/components/ACT*.tsx"
  - "src/lib/act*.ts"
  - "src/lib/comparatifPrix.ts"
  - "src/lib/accordCadre.ts"
  - "src/lib/marche*.ts"
  - "src/lib/consultationDepot*.ts"
  - "src/lib/qualifications.ts"
  - "src/lib/bpu*.ts"
  - "server/consultationDepot/**"
  - "server/routes/marches*.ts"
  - "server/routes/accordCadre*.ts"
  - "server/routes/consultationDepot*.ts"
  - "server/routes/entreprisesSearch.ts"
  - "server/rgeLookup.ts"
  - "src/pages/DepotOffres.tsx"
---

# ACT, consultation, offres, marchés, qualifications

> Règles extraites du CLAUDE.md racine, sans modification de contenu. Chargées quand Claude lit un fichier correspondant aux chemins ci-dessus.

### Suivi des entreprises consultées (ACT)

Le tableau « Entreprises consultées » de l'onglet ACT vit dans
`src/components/ACTEntreprisesTable.tsx`, sa logique pure dans
`src/lib/actEntreprises.ts` (testée) : aucune nouvelle donnée, tout se déduit
des champs déjà enregistrés dans `consultation.entreprises` (jsonb, aucune
migration).

- **Statut déduit, jamais saisi** (`statutEntreprise`) : « ne répond pas » >
  offre reçue > DCE transmis (« À relancer » dès que `relance_le` est atteinte
  sans offre, sinon « DCE envoyé ») > DCE à envoyer (`envoyer_dce`) > DCE non
  prévu. `relance_le` se lit donc comme la date de relance PRÉVUE. Les deux
  anciennes cases « Envoyer DCE » / « Ne répond pas » sont dans le menu de la
  pastille de statut, avec une troisième, « Offre remise hors ArchiOffice »
  (`offre_hors_archioffice`, jsonb, aucune migration) : statut « Offre hors
  ArchiOffice », après offre reçue et offre déposée. Elle et « Ne répond pas »
  s'excluent (écran, action groupée et `manage_consultation update`). Elle vaut
  réponse au RAO (`aRepondu`) et sort l'entreprise du bandeau « DCE à envoyer ».
- **Détail des offres (collecte) limité aux entreprises ayant remis une offre**
  (`partagerParRemise`, `src/lib/actOffresRemises.ts`, testé) : dépôt sur l'espace
  de dépôt (reçu ou intégré, pour ce lot ou tous lots), case « Offre remise hors
  ArchiOffice », date de réception d'offre, ou saisie existante (montant, prix de
  poste, négociation) : **une entreprise chiffrée ne disparaît jamais**. Un lien
  par lot « Afficher aussi les N sans offre » les remontre. Le comparatif des
  prix unitaires (`ComparatifPrixUnitaires`, prop `entreprisesDuLot` =
  `entreprisesAvecOffreDuLot` de `ACTModule`) n'a de colonnes que pour ces
  mêmes entreprises. L'analyse, l'export Excel et le PV d'ouverture ne sont pas
  filtrés.
- **Couverture** (`couverture`) : lot sous `MIN_ENTREPRISES_PAR_LOT` (3)
  entreprises (les « ne répond pas » ne comptent pas), entreprises sans lot,
  sans email alors que le DCE reste à envoyer. Un lot sous-couvert propose des
  contacts « Entreprise » dont un corps d'état recoupe l'intitulé du lot
  (`suggererContacts`, rapprochement par radicaux de 5 lettres : une
  suggestion que l'architecte confirme, pas une affectation).
- **Adresses reportées sur la fiche contact** : à la sortie des champs « e-mail » et « autres adresses » d'une
  ligne, `syncEmailsToContact` (`ACTModule.tsx`) écrit les adresses saisies sur la fiche (`completerEmailsContact`,
  `actEntreprises.ts`, testée). Une adresse CORRIGÉE (le tableau mémorise les adresses à l'entrée du champ) remplace
  l'ancienne là où elle se trouve sur la fiche ; une adresse simplement supprimée de la ligne reste sur la fiche.
  Les autres nouvelles adresses remplissent les emplacements VIDES (`email_work`, `email`, `email_home`, `email_other`),
  sans doublon (casse ignorée) ; au-delà de quatre adresses, le surplus reste sur la ligne. **Ligne sans fiche** : si
  elle a un nom et une adresse, la fiche d'une entreprise déjà connue est reprise (même adresse, puis même nom exact),
  sinon une fiche « Entreprise » est créée (nom, adresses, corps d'état de la ligne) et liée à la ligne. Aucune migration.
- **Téléphone et qualification** : la colonne « Qualification » du tableau porte la pastille (`QualificationBadge`) ;
  sous le nom de l'entreprise, le champ téléphone lit la fiche contact (`telephoneEntreprise`) et, à la sortie du
  champ, y reporte le numéro saisi (`completerTelephoneContact`, `syncTelephoneToContact` dans `ACTModule.tsx`) :
  il remplace le champ qui portait le numéro affiché, à défaut `phone_work`. Un champ vidé n'efface jamais la fiche.
  Sans fiche liée à la ligne, le champ est grisé. Aucune migration, rien n'est copié dans la consultation.
- **Envoi du DCE** : le bouton de ligne ouvre `MailComposeModal` (prop
  `initial`) prérempli avec les lots de l'entreprise et les pièces du DCE qui
  la concernent ; à l'envoi, `dce_transmis_le` est posée. Les pièces du DCE
  ne sont que des intitulés : les fichiers se joignent dans la fenêtre de
  message. Chaque entreprise ne doit voir que son propre message. **L'envoi groupé existe,
  sans changer ce principe** : un message UNIQUE (objet et corps communs, jetons `{{lots}}`,
  `{{depot}}`... remplacés entreprise par entreprise) mais un mail INDIVIDUEL par entreprise, jamais de
  destinataires visibles entre eux. Deux entrées : « Envoyer le DCE… » dans les actions groupées
  (sélection) et le bandeau « DCE à envoyer » (`entreprisesDceAEnvoyer` : case cochée, DCE non parti, ni
  « ne répond pas » ni offre reçue). `act/DceEnvoiGroupeDialog.tsx` : aperçu par entreprise,
  confirmation avant départ, envoi en série, rapport par entreprise, « Relancer les échecs ». Seuls les
  envois RÉUSSIS posent `dce_transmis_le` (au fil de l'eau, `marquerDceEnvoye` repart de la dernière
  liste). Écartées avec motif : sans adresse, sans lot, « ne répond pas » (`planEnvoiGroupe`) ; décochée
  d'office une entreprise qui a déjà reçu le DCE (un nouvel envoi révoque son lien de dépôt). Logique
  pure testée : `src/lib/dceEnvoiMessage.ts` (modèle et jetons, le même que le mail d'une seule
  entreprise : `DceMailDialog` l'utilise aussi), `dceEnvoiGroupe.ts` (plan) ; préparation des fichiers et
  du lien de dépôt dans `dceEnvoiPreparation.ts` ; envoi sans fenêtre dans `mailEnvoiDirect.ts` (mêmes
  routes que `MailComposeModal` pour un nouveau message : si l'une change, l'autre aussi). Les pièces du
  marché sont générées une fois pour tout l'envoi. Plafond de 25 Mo par message : une entreprise trop
  lourde échoue seule, avec le motif. Pas de bloc « dossier partagé » dans le message groupé : ces
  pièces restent sur la page de dépôt.
- **Visite de site dans les messages** : `consultation.visite_site { lieu, consignes }` (jsonb, saisi sous
  « Créneaux de visites ») et, par entreprise, `visite_convoquee_creneau_id` / `visite_convoquee_le`
  (jsonb, aucune migration). Le jeton `{{visite}}` du mail du DCE (individuel et groupé) cite le créneau
  affecté à l'entreprise, à défaut les créneaux À VENIR à choisir (`visitePourMessage`, `actVisites.ts`) ;
  sans créneau citable, rien n'est annoncé (un lieu seul ne suffit pas). Un mail du DCE qui cite le
  créneau affecté vaut convocation (`marquageEnvoi` : seulement si le texte envoyé contient bien le bloc,
  l'architecte pouvant l'avoir retiré du modèle). **Convocation dédiée** : bouton « Convoquer à la
  visite » (mode `visite` de `DceEnvoiGroupeDialog`, modèle `MODELE_CORPS_VISITE`, aucune pièce jointe ni
  lien de dépôt). Un créneau modifié depuis la dernière convocation affiche « à renotifier »
  (`aRenotifier`) et l'entreprise redevient cochée ; une entreprise déjà convoquée pour son créneau
  actuel est décochée d'office. La page de dépôt n'affiche pas encore la visite (livraison suivante).
  **Entreprise ayant déjà visité** (`aDejaVisite` : créneau affecté ET `visite_presence = 'presente'`, `actVisites.ts`) :
  `visitePourMessage` ne rend rien, donc le jeton `{{visite}}` d'un renvoi du DCE n'annonce ni ne propose aucune visite
  (individuel et groupé) ; elle n'est plus « à convoquer » (`entreprisesAConvoquer`) et la convocation dédiée l'écarte avec le
  motif `deja_visite` ; la page de dépôt (`visiteDeLinvitation`, `consultationDepotPublic.ts`) ne lui montre plus de visite.
  **Exports des visites** (`src/lib/actVisitesExport.ts`, boutons sous « Créneaux de visites ») : liste des entreprises
  ayant fait la visite avec date et heure (PDF et Excel, `entreprisesAyantVisite`, classées par date puis par nom) et
  **tableau d'émargement** PDF paysage (`planEmargement`) : une page par créneau avec ses entreprises inscrites, lots, lieu,
  colonnes représentant, fonction, téléphone et signature à remplir à la main, quatre lignes vierges ; sans créneau défini,
  une feuille générale reprend toutes les entreprises consultées. Aucune migration. Tests : `actVisitesDejaVisite.test.ts`.
- **Versement au DCE depuis l'onglet PRO** (`act/DceVersementPro.tsx`) : CCTP et DPGF, un fichier par lot, **toujours
  sans prix**. Le DPGF existe en PDF (« DPGF (sans prix) ») et en **Excel** (« DPGF Excel (sans prix) », `produireDossier`
  format `autre`, `avecPrix: false`, `deposerFichierDce({ mimeType })`). **Nom des fichiers versés** (`nomFichierDce`,
  RC, CCAP, CCTP, DPGF) : `Code Nom Pièce [Lot NN] Ind X.ext`, par exemple « 2604 SELIA DPGF Ind A.xlsx » ou
  « 2604 SELIA CCTP Lot 05 Ind B.pdf » (le lot, sans son titre, seulement pour une pièce propre à un lot ; le nom n'est pas
  répété s'il est le code ; accents et espaces gardés, caractères interdits retirés). La fenêtre d'envoi groupé a une case
  « Cocher toutes les entreprises » (celles qui peuvent recevoir le message, déjà servies comprises). Le
  classeur est une pièce DISTINCTE du PDF du même lot (intitulé « DPGF (Excel) - Lot xx ») : `documentDeLaPiece` retrouve la
  pièce par type ET intitulé, donc l'Excel n'est jamais pris pour une nouvelle version du PDF (et inversement).
- **Envoyer des documents choisis** (`act/DceEnvoiDocumentsPanel.tsx`, sous la matrice des pièces du DCE) : un document seul
  (bouton de sa ligne) ou une sélection de documents mis à jour (indice et date du fichier affichés), à plusieurs
  entreprises. Mode `documents` de `DceEnvoiGroupeDialog` (message unique, un mail individuel par entreprise). Sont proposées
  les entreprises que les pièces concernent (`entreprisesConcerneesParPieces` : pièce « tous lots » ou l'un de SES lots), sans
  exiger qu'elles aient déjà reçu le DCE ; chacune ne reçoit que ceux des documents choisis qui touchent ses lots
  (`ContexteEnvoiDce.piecesChoisies`), avec le tableau d'indices complet, ni pièces du marché ni nouveau lien de dépôt (le
  sien reste valable). Ce n'est pas la transmission du DCE : `marquageEnvoi` ne pose rien (`dce_transmis_le` intact). Modèle
  `MODELE_*_DOCUMENTS`. Pas de suivi « déjà envoyé » par document. Tests : `dceEnvoiDocuments.test.ts`.
- **Ajout d'une entreprise** (`EntrepriseAddForm.tsx`, bouton « Ajouter » de l'en-tête) : un mini
  formulaire au-dessus du tableau (entreprise choisie dans les contacts ou créée sur place, email,
  corps d'état, lots, dates, DCE à envoyer) remplace l'ancienne ligne vide ajoutée tout en bas. À
  l'enregistrement la ligne se classe sous son lot (le tableau est regroupé par lot), les filtres sont
  levés, la page défile jusqu'à elle et elle est surlignée (`miseEnAvant`). Sans lot choisi, les lots
  sont PROPOSÉS d'après le corps d'état de la fiche (`lotsCorrespondants`, même rapprochement par
  radicaux que les suggestions de contacts) tant qu'on n'y a pas touché. Une fiche déjà consultée n'est
  jamais dupliquée : les lots choisis s'ajoutent à sa ligne. « Enregistrer et ajouter une autre » garde
  les lots, usage courant en série sur un même lot.
- **Actions groupées** sur la sélection (lots, DCE transmis aujourd'hui,
  relance, ne répond pas, retirer). Sous 768 px le tableau devient une liste
  de cartes (`useMediaQuery`, un seul rendu monté à la fois).
- **Enregistrement automatique** (`ACTModule.tsx`) : toute modification de la
  consultation (ajout d'une entreprise compris) est écrite 1,2 s après la
  dernière frappe, le bouton « Sauvegarder » restant disponible. Trois garde-fous
  à ne pas défaire : rien n'est écrit avant la fin de la lecture (`loaded`),
  sinon une saisie précoce écraserait la consultation enregistrée par une
  consultation vide ; les écritures sont chaînées (`saveChain`) et
  `editVersion` empêche une écriture en vol d'effacer l'état « à enregistrer »
  d'une modification arrivée entre-temps ; un échec relance une tentative
  après 5 s et le dernier état est écrit au démontage.
  **Incident SELIA (11/12/2026)** : la consultation (80 entreprises, 10 offres, 23 documents DCE) avait été écrasée à vide
  parce que l'écran se déclarait « chargé » même quand la lecture échouait. Règles qui en découlent, à ne pas défaire :
  1. **Lecture garantie** : `useLectureGarantie` (`src/hooks/useLectureGarantie.ts`) ne passe à `pret` que sur une lecture
     réussie, ou sur une 404 / un `null` (première ouverture légitime). Toute autre issue (réseau, 401, 403, 5xx, données
     illisibles) affiche un écran d'erreur avec « Réessayer », sans autosave ni bouton « Sauvegarder » actifs. Jamais de
     `catch` vide ni de `finally { setLoaded(true) }`.
  2. **Serveur** : `PUT /api/projects/:id/act` lit l'existant (une lecture en erreur LÈVE) et refuse en 409
     `EMPTY_REPLACE_REFUSED` de remplacer `consultation`, `companies` ou `lots` non vides par du vide, sauf
     `?confirmEmpty=1` (`server/blockReplaceGuard.ts`, partagé avec DPGF, BPU et planning de chantier).
  3. **Concurrence optimiste** : l'écran envoie `base_updated_at` ; si la ligne a changé, 409 `DOC_STALE`, rien n'est écrit,
     l'écran propose de mettre sa version de côté (copie locale + téléchargement JSON) puis de recharger.
  4. **Instantanés** (`server/blockSnapshots.ts`, `server/routes/blockSnapshots.ts`, `supabase/migrate_block_snapshots.sql`) :
     `protegerRemplacement` / `copieAvantRemplacement` copient l'ancien contenu dans `block_snapshots` avant une réduction
     forte (`remplacement_fort`) ou un vidage confirmé (`vidage_confirme`) ; copie en échec = 500 `SNAPSHOT_FAILED`, rien
     d'écrit ; table absente (instance non migrée) = ignorée avec un journal. 20 copies par (cabinet, affaire, bloc).
     Routes de lecture `GET/POST /api/projects/:id/snapshots` ; aucune route de restauration, aucun écran de parcours.
  5. **Verrous du BPU et du planning** : BPU, empreinte sha1 du document stocké rendue en `_rev` et renvoyée en
     `?baseRev=` (409 `DOC_STALE`, sans migration, mise à jour conditionnelle sur `updated_at` en plus) ; planning,
     `updated_at` rendu avec la lecture et renvoyé en `?baseUpdatedAt=`. Écrans : `ProTab`, `PlanningChantierTab`.
  6. Tests : `tests/blockReplaceGuard.test.ts`, `tests/lectureGarantie.test.ts`, `tests/blockSnapshots.test.ts`.
  7. **Apports de #816 conservés** : la création d'une ligne ACT vérifie que l'affaire est du cabinet (404) ; `manage_consultation list` rend
     `include_contact_details`, `include_geographic_analysis` et des codes d'erreur de lecture distincts (`ACCESS_DENIED`,
     `PROJECT_NOT_FOUND`, `CONSULTATION_READ_FAILED`) ; une question d'entreprise prévient aussi par e-mail. Le garde de vidage
     est `server/blockReplaceGuard.ts` (409 `EMPTY_REPLACE_REFUSED`, `?confirmEmpty=1`), pas `actConsultationGuard.ts`, retiré.
- `MultiSelectDropdown` (cases à cocher dans un popover) sert aux corps d'état
  et aux lots ; son `triggerContent` en fait aussi le menu de la pastille.

### Saisie des offres au total ou poste par poste, et comparatif des P.U. (ACT)

L'import des offres a quitté l'onglet PRO : le DPGF et le DQE/BPU n'ont plus ni bouton « Importer une offre », ni « Verser au comparatif », ni colonnes d'offres (`ColSet` n'a plus que `bpu` et `dqe`). Tout se fait dans la phase « Collecte des offres » de l'ACT. **Aucune migration** : les offres restent dans `OffreDocument` (`dpgfs.offres`, `bpu_data.offres`, mêmes routes, même remontée des prix vers la bibliothèque), seule l'interface a bougé.

- **Un mode de saisie par couple lot x entreprise** (`consultation.offres[].mode_saisie`, jsonb) : `total` (on tape `montant_base`) ou `postes` (les P.U. sont dans `OffreDocument.prix` et `montant_base` **en est déduit**, jamais saisi). Sans mode enregistré, `modeEffectif` déduit : un montant saisi veut dire « total », des prix reçus (portail de dépôt, ancien import PRO) veulent dire « postes ». Un effet de `ACTModule` recalcule `montant_base` des offres « postes » quand les prix changent ailleurs. Passer en « postes » écrase le montant saisi par le total calculé.
- **Document de référence** : `consultation.document_reference` (`dpgf` par défaut, ou `bpu`) ; le lot du document se retrouve par `Lot.projectLotId`. `useOffresDocument` (`src/hooks/`) lit le document et ses offres et écrit en série.
- **Saisie** (`act/OffrePostesDialog.tsx`) : un P.U. par article en regard de l'estimation et de l'écart, « pour mémoire » (`null`, jamais 0), postes ajoutés par l'entreprise, collage d'une colonne de tableur, Entrée passe à la ligne suivante. `repartirSaisie` (`src/lib/comparatifPrix.ts`, testé) range chaque prix **dans l'offre qui le porte** (la plus récente), les prix nouveaux dans l'offre « Saisie manuelle », un prix effacé disparaît de toutes. Plusieurs fichiers d'une même entreprise se superposent (`prixEntreprise`, le plus récent gagne). L'import d'un bordereau (`OffreImportDialog`) passe en « postes » les lots de l'entreprise qu'il chiffre.
- **Comparatif** (`act/ComparatifPrixUnitaires.tsx`, logique pure `construireLot`) : par lot, colonne **Estimation** (P.U. du document) puis un P.U. par entreprise, médiane, meilleur prix (au moins deux entreprises), écart à l'estimation (rouge au-delà de +15 %, ambre en dessous de -15 %), total du lot calculé (base seulement, options et PSE comparées mais non comptées), classement. Une entreprise au total seul reste dans les totaux et le classement, colonne hachurée sans détail. Filtre « écarts de plus de 10 % ou pour mémoire ». Sous 768 px, une carte par article.
- **`consultation.comparatif` se dérive des offres** pour les lots rattachés au document (`comparatifDepuisOffres`, via `versComparatif`) : l'analyse, la négociation, le RAO et l'export Excel le lisent par `consultationCourante`. Les lots sans lot de document gardent le tableau manuel (« Comparatif manuel »).
- **Saisie par poste depuis le MCP** (`set_postes`, voir `agents-mcp.md`) : mêmes données que « Saisir les postes » (offre
  « Saisie manuelle » du DPGF, `postesAjoutes`), même total déduit ; `consultationPostes.ts` recopie `chapitresDuLot`,
  `totalLotPostes` et `repartirSaisie` de `comparatifPrix.ts` : **toute évolution de l'un se répercute sur l'autre**.
- **Offre partielle** (`Offre.partielle`, `Offre.perimetre`, jsonb, aucune migration) : un devis qui ne chiffre
  qu'une partie du lot (spécialiste en chape, par exemple) se coche « Partielle » dans la collecte des offres, avec
  son périmètre en clair. Elle reste visible (badge ambre, périmètre sous le nom, RAO et comparatif) mais n'est
  **jamais classée, notée ni prise pour moins-disante** : `offresComparables` (`actNegociation.ts`, donc `reperesLot`,
  la synthèse économique et la moyenne), l'analyse de `ACTModule` et le RAO (`actAnalysisExport.ts`) l'écartent. Un lot
  qui n'a que des offres partielles est donc compté à son estimation dans les totaux. Elle peut encore être attribuée
  (bouton « Attribuer »), ce qui ne dit rien du reste du lot. Écrite par le MCP avec `set_offre` (`partielle`, `perimetre`).
  Pas encore fait : le comparatif des P.U. (`comparatifPrix.ts`) et l'export Excel du comparatif ne la distinguent pas.
- **Pas encore fait** : la négociation travaille toujours sur les totaux et les lignes d'option, pas sur les P.U. ; l'export Excel du comparatif n'a pas de colonnes de P.U. par entreprise (il exporte les montants par article) ; interface non vérifiée dans un navigateur réel.
- Tests : `src/lib/__tests__/comparatifPrix.test.ts`.

### Négociation des offres (ACT) : fiches, options, synthèse économique

Phase « Négociation » du module ACT, entre la collecte et l'analyse. Tout vit
dans la consultation (`act_data.consultation`, jsonb) sous des clés
facultatives : **aucune migration SQL**, une consultation ancienne reste
valide. La logique pure est dans `src/lib/actNegociation.ts` (testée), l'écran
dans `src/components/act/` (`NegociationPhase` : fiches par lot, pièces
reçues, synthèse économique), les exports dans `src/lib/actNegociationExport.ts`.

- **La base reste `Offre.montant_base`** (source unique du prix de base). Les
  options et variantes sont des `LigneOffre` de la négociation du couple
  lot x entreprise (`consultation.negociations`). Une **option s'ajoute au
  total, une variante est une offre de substitution** et n'y entre jamais. Même
  éditeur (`LignesOffreEditor`) à l'ouverture des plis (collecte) et en
  négociation.
- **Trois étages de prix** : ouverture, vérifié (`montants_verifies`, seulement
  quand il diffère), courant (le dernier tour qui a touché la ligne, tours lus
  dans l'ordre des dates). Un tour ne porte que les lignes qui ont bougé.
  Total, gain, reste à obtenir et statut (`à vérifier`, `à négocier`, `en
  négociation`, `offre finale`, `retenue`, `écartée`) se **déduisent**, jamais
  saisis.
- **L'analyse, l'attribution et les exports lisent le prix courant**
  (`offresAuPrixCourant`, `montantAttribution`), pas celui de l'ouverture ; le
  montant d'ouverture reste affiché barré à côté. Une offre sans négociation se
  comporte exactement comme avant.
- **Synthèse économique** (`lignesSynthese`, `totauxOperation`) : estimations
  APD, PRO base et PRO + options par lot (saisies, à défaut l'estimatif du
  sous-total du DPGF versé au comparatif), moins-disant et moyenne, écarts en
  euros et en pourcentage, objectif (saisi, à défaut celui de l'offre
  moins-disante), décision. **Un lot sans offre exploitable est compté à son
  estimation** dans les totaux, sinon le dépassement serait faussé. Une offre
  non conforme ou écartée de la négociation n'entre jamais dans la comparaison.
- **Tolérance du CCAP** (`controleTolerance`) : estimation actualisée par
  `indice connu / indice à la date de l'estimation` (BT01), plafond = estimation
  actualisée x (1 + tolérance), trois niveaux (sous l'estimation, dans la
  tolérance, au-delà). Taux de TVA et de tolérance dans `consultation.parametres`.
- **Pièces reçues** (`pieces_recues`, entreprise -> pièces cochées) : pièces
  administratives de la consultation + pièces d'offre (`PIECES_OFFRE_DEFAUT`).
  « Marquer non conforme » est un geste explicite, jamais automatique.
- **Exports** à la charte (nuances de gris, « P1|2 ») : PV d'ouverture par lot,
  fiche de négociation d'une entreprise, synthèse en PDF et en Excel (feuille
  « Synthèse » avec formules de somme, feuille « Négociation »). Les montants
  des PDF passent par un `euros()` qui remplace l'espace fine U+202F, absente des
  polices de jsPDF (sinon « 31 /210 » : voir la note d'honoraires plus haut).

### Import d'une offre : autocomplétion et documents reçus hors plateforme

La fenêtre « Importer une offre » (`OffreImportDialog`, appelée depuis l'ACT avec `onDocumentsRecus`) :

- **Champ entreprise à l'autocomplétion** (`act/EntrepriseConsulteeCombobox.tsx`, recherche `rechercherEntreprises` de
  `src/lib/offresRecues.ts`) : accents, casse et ponctuation ignorés, tous les mots saisis exigés, début de mot classé
  avant simple inclusion. Choisir rattache l'entreprise de la consultation (`entrepriseId`), un autre nom reste saisi tel
  quel. Distinct de `EntrepriseAutocomplete` (fiches contacts, avec création de fiche).
- **Documents hors plateforme** : la zone de dépôt accepte plusieurs fichiers (clic ou glisser-déposer) : PDF, Word,
  Excel, ODS, ODT, CSV, ou un **dossier ZIP** (`lireDepot`, `src/lib/offresRecues.ts`, testé). Le ZIP est ouvert en
  mémoire, sous-dossiers compris ; sont écartés avec motif les formats non acceptés, les chemins non sûrs (`..`,
  absolu, lecteur), les parasites (`__MACOSX`, fichiers cachés), les doublons, et au-delà des plafonds (50 Mo par
  pièce, 200 Mo d'archive, 400 Mo décompressés, 100 pièces). Sans bordereau à analyser, le bouton devient « Enregistrer N documents ».
- **Bordereau trouvé dans un ZIP** (`choisirBordereau`, `src/lib/piecesOffreClassement.ts`, testé) : un tableur déposé seul
  passe avant ceux d'un ZIP ; dans un ZIP, le mieux nommé (DPGF, BPU, DQE, puis pièce financière, puis nom muet) est
  proposé, jamais une pièce technique ou administrative. À égalité (un DPGF par lot), rien n'est choisi : l'architecte
  désigne le bon (« Analyser ce tableur », « Ne pas analyser »). Un bordereau tiré d'un ZIP est AUSSI rangé avec les pièces,
  déjà traité (`PieceRecue.traitee`).
- **Classement des pièces** (`classerPiece`, même fichier) : financier, technique, administratif, à classer, d'après le nom
  du fichier puis ses dossiers, jamais le contenu. Corrigeable dans la fenêtre et dans le panneau ; le choix est enregistré
  (`OffreFichierRecu.nature`, jsonb, aucune migration) et l'emporte. Une pièce antérieure sans `nature` se lit au nom (`natureDe`).
- **Bouton « Importer une offre »** dans « Dépôts des entreprises » (y compris sans dépôt en ligne) : même fenêtre que
  « Importer un bordereau chiffré ».
- **Rangement** (`enregistrerDocumentsRecus`, `ACTModule`) : chaque pièce est envoyée par `POST /api/documents`
  (catégorie « Consultation - offres reçues », phase ACT) puis référencée dans `consultation.offres_recues_fichiers`
  (jsonb, `OffreFichierRecu`, **aucune migration**, aucune lecture du contenu). Les pièces non envoyées sont rendues à la
  fenêtre, qui ne garde qu'elles : un nouvel essai ne crée pas de doublon. Panneau `act/OffresHorsPlateformePanel.tsx`
  sous les dépôts du portail : ouvrir, marquer comme traité, retirer (le document reste dans l'affaire).
- **Lire les montants (plan Pro et supérieurs)** : `POST /api/projects/:projectId/offres-recues/:documentId/analyser`
  (`server/routes/offresRecues.ts`, `tests/offresRecuesAnalyse.test.ts`). Même lecture que les remises du portail
  (`analyserFichier`, `server/consultationDepot/analyse.ts` : texte puis règles, sans modèle ni coût ni OCR), mais **le
  portail exige Enterprise, cette lecture s'ouvre dès le plan Pro** (`isPlanAtLeast(plan, 'pro')`, 403 `plan_requis`
  sinon, essai expiré compris) et n'a besoin d'aucun lien ni drive externe. La route ne lit que les documents de CETTE
  affaire et de CE cabinet de catégorie `CATEGORIE_OFFRES_RECUES` (404 sinon), seulement PDF, Word, Excel, ODS, ODT
  (`estLisible`, 400 sinon), relit les octets (`verifierOctets` : macros, actions PDF à l'ouverture) avant de lire, et
  rend 404 si le fichier a disparu du drive. Les octets viennent du drive du cabinet (`parseExternalRef`) ou de
  Supabase Storage (`readStorageObject`). Écran : bouton « Lire les montants » du panneau, même dialogue que le portail
  (`AnalyseMontantsDialog`, prop `urlAnalyse`) ; « Utiliser comme offre de base » pose le montant sur le lot choisi
  (`appliquerSaisie`) et marque la pièce traitée, seulement si l'entreprise figure dans la consultation. Une SUGGESTION,
  jamais appliquée seule.
- **Pas encore fait** : choix du lot par pièce (elles reprennent les lots de l'entreprise), interface non vérifiée dans
  un navigateur réel.

### Import d'une offre limité au lot chiffré

Le rapprochement ne porte que sur le ou les lots de l'offre (`src/lib/porteeImport.ts`, testé), jamais sur tout le document :

- **Portée par défaut** (`porteeParDefaut`) : le lot d'où part l'import (bouton « Importer » d'une ligne, lot de la remise du
  portail), sinon le ou les lots de l'entreprise (`lots_ids` via `Lot.projectLotId`), sinon tout le document. Modifiable par
  « Lot chiffré par ce fichier » et « Changer de lot » (retour à l'étape 1, l'analyse est relancée).
- **Tout suit la portée** (`docPortee`) : menu « Rattacher à… », rapprochement automatique, « Créer un poste » (rangé dans ce
  lot même si l'entreprise numérote « 4.12.5 »), articles non chiffrés et écart à l'estimation.
- **Lignes d'un autre lot** (`ResultatImport.horsPortee`) : même référence, ou même numéro ET même désignation qu'un article
  d'un lot écarté ; annoncées, jamais importées ni proposées en postes. Le numéro seul ne suffit pas.
- Le mode « document » (remplir un DPGF vierge) n'est pas limité.

### Postes ajoutés par une entreprise et import dans un document vierge

Une ligne du fichier d'une offre qui ne correspond à aucun article du marché
(`OffreImportDialog.tsx`, étape de rapprochement) se rattache à la main ou, au
choix dans le menu « Rattacher à… », **devient un poste** (« + Créer un poste »).
Un bouton crée d'un coup un poste pour toutes les lignes non rattachées.

- **Le poste vit dans l'offre, pas dans le document** : `OffreDocument.postesAjoutes`
  (`PosteAjoute`, `src/types/dpgf.ts`, jsonb, aucune migration, les routes
  `/dpgf/offres` et `/bpu/offres` le conservent déjà). Le DPGF/BPU de référence reste celui que toutes les
  entreprises ont chiffré. Le lot du poste se déduit du premier segment de son numéro (« 02.05 » ->
  lot « 02 »), à défaut du lot de la ligne précédente, à défaut du premier lot
  (`src/lib/postesAjoutes.ts`, testé). Sans quantité annoncée, un poste vaut 1 ; son montant entre dans
  `totalOffreHT`, affiché « dont X de postes ajoutés ». Chaque poste laisse aussi une anomalie `ligne_ajoutee`.
- **Marqué dans l'analyse** : `versComparatif` (`src/lib/bpuToAct.ts`) verse ces postes sous une section
  « Postes ajoutés par les entreprises » de leur lot, avec `ComparatifArticle.ajoute_par`, seule l'entreprise
  concernée ayant un prix ; le sous-total du lot les compte. `ACTModule.tsx` colore la ligne (violet, couleur
  de donnée) avec la pastille « Ajouté par … » ; l'export Excel du comparatif (`actAnalysisExport.ts`) ajoute
  « (ajouté par … ) » au libellé, la couleur n'y passant pas. Une offre écartée n'ajoute rien.
- **Rattacher une proposition à un poste du DPGF** (`PosteAjoute.articleId`, jsonb de l'offre, aucune migration) : une
  entreprise qui chiffre un poste du DPGF en forfait ou en variante (« poste 3.2 du DPGF, chiffré en forfait ») le rend
  d'abord comme poste ajouté ; l'architecte le RATTACHE ensuite à l'article qu'il chiffre. Le montant reste dans le total
  du lot (aucun double compte, le classement ne bouge pas), seule sa PLACE change : il s'affiche sous la ligne de l'article
  dans la colonne de l'entreprise (« Proposition : … », bouton « Détacher ») et sort de la section « Postes ajoutés par
  les entreprises ». Dans le comparatif enregistré (`versComparatif`), il s'ajoute au prix de l'article de l'entreprise
  (`ComparatifArticle.propositions`) ; l'export Excel et le RAO l'écrivent « (proposition rattachée, entreprise : poste) ».
  Un `articleId` qui ne désigne plus un article du lot est ignoré (`articleRattache`) : le poste redevient un poste ajouté
  ordinaire. Gestes : liste « Rattacher à un poste du DPGF… » sur chaque poste ajouté (`ComparatifPrixUnitaires`),
  **suggestion** tirée du texte (`suggererRattachement` : « poste 3.2 » renvoie l'article de code 3.2, seulement s'il est
  UNIQUE dans le lot) confirmée d'un clic ou par « Rattacher les N suggestions » (jamais appliquée seule), et même choix
  dans « Saisir les postes » (`OffrePostesDialog`, qui doit conserver `articleId` à l'enregistrement). Écriture par
  `rattacherPostes` (`ACTModule`, une écriture par entreprise, offres seulement : le DPGF n'est jamais modifié). Si
  l'entreprise a aussi un P.U. sur l'article, la proposition s'AJOUTE à ce prix (à détacher si elle le remplace).
  `set_postes` du MCP conserve le rattachement quand il rejoue un poste. Tests : `src/lib/__tests__/postesAjoutes.test.ts`.
  **Plusieurs postes pour un seul article** : une entreprise qui détaille un poste du DPGF en plusieurs lignes (meuble,
  plan de travail, électroménager pour le poste 3.2) voit toutes ces lignes rattachées au MÊME article (plusieurs
  `articleId` identiques, `versComparatif` les liste toutes dans `propositions` et additionne leurs montants). Geste : cocher
  les postes ajoutés d'UNE entreprise (case devant la désignation, `ComparatifPrixUnitaires`), puis « Rattacher la sélection à
  un poste du DPGF… » dans l'en-tête de la section (une seule écriture par entreprise via `onRattacher`). La sélection
  est limitée à une entreprise ; « Détacher » reste par proposition.
  Pas encore fait : cartes mobiles du comparatif, rattachement à l'import d'un bordereau (`OffreImportDialog`), prise en
  compte dans le snapshot du marché (`marcheAct.ts`, le poste reste sous son chapitre dédié), interface non vérifiée
  dans un navigateur réel.
- **Remise commerciale** (`src/lib/remiseCommerciale.ts`, jsonb de la consultation, aucune migration) : une entreprise peut
  consentir une remise sur son prix final, en POURCENTAGE ou en MONTANT HT (`RemiseCommerciale { mode, valeur }`). Elle
  s'applique au prix de BASE de l'offre (celui qui est comparé, noté et attribué) ; les options et variantes ne sont pas
  remisées. Deux endroits. **Offres** (phase Collecte) : `Offre.remise` et `Offre.montant_brut` ; `montant_base` reste LE
  prix final lu par tout le reste (classement, négociation, attribution, RAO), `montant_brut` mémorise le prix avant remise
  et n'existe que si une remise s'applique. La remise se règle sous le montant (`RemiseInput`) ; en « total du lot » on
  tape le prix avant remise, en « poste par poste » la remise s'applique au total calculé et survit à chaque
  recalcul (`montantsAvecRemise` dans `changerMode`, `enregistrerSaisie`, `confirmerImport` et l'effet de lecture).
  Un prix imposé de l'extérieur (acte d'engagement, dépôt d'offre) EFFACE la remise et le brut. **Négociation** :
  `TourNegociation.remise`, saisie à chaque tour ; la dernière remise saisie s'applique au dernier prix de base
  (`remiseCourante`, `baseA(..., 'courant')`), un tour sans remise n'y touche pas, une valeur 0 la retire. Elle compte dans
  le gain obtenu, le prix lu par l'analyse (`offresAuPrixCourant`), le montant d'attribution et la fiche PDF
  (lignes « Remise commerciale » et « Base après remise »). Plafonnée au prix (jamais négatif). Tests :
  `remiseCommerciale.test.ts` et `actNegociation.test.ts`. Pas encore fait : le comparatif des prix unitaires
  (`versComparatif`) et son export Excel n'affichent pas la remise (ils restent aux P.U. de l'entreprise), la remise
  n'est pas répartie sur les options, interface non vérifiée dans un navigateur réel.
- **Même dialogue pour remplir un document vierge** (`mode="document"`) : onglet PRO, menu « Importer un fichier
  (créer les postes) » du DPGF, du DQE/BPU et du CCTP (bouton). Pas d'entreprise ni de prix obligatoire
  (`detectHeader(..., { prixOptionnel })`, un CCTP n'a que des désignations) ; les lignes absentes du document
  sont cochées « à créer » d'office et `ajouterLignesAuDocument` les range lot > chapitre > article (premier
  segment = lot, deuxième = chapitre quand le numéro en compte trois, sinon un chapitre « Articles
  importés »). Un lot ou un chapitre existant est complété, jamais dupliqué, aucun article existant n'est
  modifié. `ProTab` écrit par `setDpgf`/`setBpu` et non `editDpgf`/`editBpu` : ceux-ci enverraient chaque
  nouvelle ligne à la bibliothèque d'ouvrages, que des centaines de lignes tierces n'ont pas à enrichir d'office.

### DQE : chapitres de marché subséquent, sélection, dépôt de fichier

`BPUChapitre.msCode` (« Ms1 », jsonb, aucune migration) rattache un chapitre du bordereau à un marché subséquent ; sans code, le chapitre relève de l'accord-cadre. Un lot porte côte à côte ses chapitres d'accord-cadre et ceux de chaque subséquent. Menu Ajouter > « Chapitre de marché subséquent » (code suivant proposé), actions de sélection « Marché subséquent » / « Accord-cadre », vue filtrable (menu Marché > Afficher). `ExportSelection.marches` (`AC_EXPORT` ou code Ms) isole un marché à l'export (`filtrerPourExport`, `marcheDuChapitre`, `src/lib/exportPerimetre.ts`, testé) ; la fenêtre d'export n'offre la section que si le bordereau en contient. Le lien avec l'émission d'un subséquent de l'onglet RDT n'est pas fait. Le tableau a des cases à cocher et « Tout sélectionner », un crayon pour modifier un chapitre, et reçoit un tableur déposé (`onDropFichier` : bordereau vierge, lignes en articles ; sinon offre à rapprocher). Un PDF est refusé avec un message : seul Excel, ODS et CSV sont lus.

### Accords-cadres et marchés subséquents (onglet RDT)

Un accord-cadre est une ligne de `marches_entreprises` (`type_marche = 'accord_cadre'`) ; chaque marché
subséquent en est une ligne enfant (`type_marche = 'subsequent'`, `parent_marche_id`, `numero_subsequent`). Les
OS, situations et certificats de paiement s'accrochent tous à `marche_id` : un subséquent se paie donc comme
n'importe quel marché, sans code propre. Colonnes dans `supabase/migrate_marches_subsequents.sql`
(`mode_execution`, `montant_mini_ht`, `montant_maxi_ht`, `date_fin_accord_cadre`, `objet`, `lignes_commande`,
`date_notification`) ; toutes facultatives, un marché existant reste un marché ordinaire. Réservé aux affaires
dont le maître d'ouvrage est public (`is_public_client`), à un ou plusieurs titulaires (voir plus bas).

- **Le plafond se contrôle en base, jamais dans le code applicatif** : `enregistrer_marche_subsequent(tenant,
  accord-cadre, ligne, id?)` prend un verrou de ligne sur l'accord-cadre, vérifie signature, fin et maximum,
  numérote (`max + 1` sous ce même verrou, pas `document_sequences`) et écrit dans la même transaction. Deux
  émissions simultanées ne franchissent donc pas le maximum (`tests/marchesSubsequents.test.ts`). Un
  subséquent résilié (`statut = 'resilie'`) ne consomme plus le plafond ; la fonction est réservée au rôle serveur.
- **Le montant d'un subséquent n'est jamais envoyé par le client** : `server/routes/marchesSubsequents.ts` le
  recalcule depuis les lignes (quantité x prix). Quand l'offre de l'accord-cadre est figée (`offre_snapshot.prix`),
  chaque ligne doit être un article du bordereau à un prix inférieur ou égal à celui du bordereau (`validerLignesCommande` : une
  remise en concurrence peut le faire baisser, jamais monter) ; une ligne hors bordereau est refusée, un subséquent ne crée pas de prix. Les postes ajoutés par l'entreprise ne sont pas
  commandables (absents de `offre_snapshot.prix`). Sans offre figée (accord-cadre saisi à la main), lignes libres.
- **Garde-fous des routes génériques** : `COLONNES_ACT` retire les nouvelles colonnes du POST/PUT générique de
  `marches_entreprises`, le PUT retire `montant_ht` d'un subséquent, le DELETE refuse un accord-cadre qui a des
  subséquents et un subséquent signé. Un accord-cadre n'est pas convertible s'il porte déjà des situations ; son
  maximum ne descend pas sous l'émis. Un accord-cadre doit être signé avant toute émission (dialogue de signature
  papier ou électronique, mêmes routes `/signature` que les marchés de l'ACT).
- **Logique pure** `src/lib/accordCadre.ts` (testée) : consommation (`sans_plafond`, `normal`, `proche` à 80 %,
  `atteint`, `depasse`), `verifierEmission`, `validerLignesCommande`, `articlesDuBordereau`, `libelleMarche`
  (« AC lot 02 », « MS n°3 »). Elle sert à l'aperçu à l'écran ; l'autorité reste la base.
- **Écran** : `AccordCadrePanel` (jauge `role="progressbar"`, signature, liste des subséquents), `AccordCadreDialog`
  (conditions), `SubsequentDialog` (lignes composées depuis le bordereau, total et plafond en direct),
  branchés dans `SituationsTravaux.tsx`. Chaque subséquent a aussi son bloc de marché avec ses situations. Le total
  « marchés » de l'onglet RDT exclut le montant de l'accord-cadre lui-même (le subséquent le porte déjà). Textes :
  `accord_cadre_*` (fr et en).
- **PDF** `src/lib/marcheSubsequentPdf.ts` (rendu partagé navigateur et Node, sur les briques de
  `certificatPaiementPdf.ts`) : lignes, totaux, situation du plafond, signatures du titulaire et du pouvoir
  adjudicateur ; téléchargement par `marcheSubsequentExport.ts`. Pas encore joint à une facture Chorus Pro.
- **Ordres de service** : un OS ne vise jamais un accord-cadre (400 à la création comme à la modification) ; les
  sélecteurs de marché n'offrent que les marchés exécutables et préfixent « MS n°N ».
- **Alertes** (`server/agentAlerts.ts`, aucune migration) : `accord_cadre_plafond` (80 %, atteint, dépassé ; seuil
  fixe, la clé d'alerte porte le statut pour que « proche » se referme quand « atteint » s'ouvre) et
  `accord_cadre_echeance` (fin dans 90 jours par défaut, réglable ; seulement s'il reste un minimum à atteindre
  ou du crédit à engager ; reste signalée 90 jours après la fin si le minimum n'est pas atteint). Les accords-cadres non
  signés, résiliés ou d'une affaire terminée sont ignorés.
- **Plusieurs titulaires** (`supabase/migrate_marches_subsequents_multi_titulaires.sql`) : un accord-cadre multi-attributaires
  reste un ensemble de lignes `accord_cadre`, UNE PAR TITULAIRE (son bordereau figé, sa signature, ses subséquents). Une
  ligne « de tête » porte les conditions communes ; les autres pointent sur elle par `accord_cadre_groupe_id` et n'ont aucune
  condition propre (409 si on tente de les régler). `POST .../accord-cadre` avec `groupe_avec: <tête>` fait rejoindre un marché
  ordinaire du même projet. `enregistrer_marche_subsequent` verrouille la tête PUIS le titulaire (même ordre partout, pas
  d'interblocage), cumule et numérote sur TOUT le groupe : le plafond est partagé. La tête ne se défait pas tant que des
  titulaires lui sont rattachés. `GET .../subsequents` rend `tete`, `titulaires`, tous les subséquents du groupe.
- **Remise en concurrence** (`accord_cadre_consultations`, `server/routes/accordCadreConsultations.ts`,
  `ConsultationsSection.tsx`, au moins deux titulaires) : lignes à commander (articles du bordereau + quantités), offre par titulaire
  (`prix` par article, jamais au-dessus du bordereau du titulaire, `verifierOffre`), classement du moins-disant (`classerOffres`,
  offres complètes seulement). `POST .../attribuer` réserve la consultation (`en_cours` -> `attribuee`, mise à jour
  conditionnelle), émet le subséquent sous le titulaire retenu AUX PRIX DE SON OFFRE par la même `executerEmission` (donc le même
  verrou et les mêmes refus, plafond compris) et rend la consultation à `en_cours` si l'émission échoue. Retenir une offre qui n'est
  pas la moins-disante exige un motif. Une consultation attribuée ne se supprime pas. Instance non migrée : lecture vide, 503 à l'écriture.
- **Alertes** : un groupe compte pour UN accord-cadre (plafond de la tête, subséquents de tous les titulaires). Le cycle d'alertes
  est hebdomadaire (`AGENT_ALERTS_INTERVAL_HOURS`) ; pas de carte de tableau de bord, le blocage à l'émission reste immédiat.
- **Agents et MCP** : `manage_accord_cadre` (`businessTools.ts`, scope `marches_entreprises`) : `list`, `emit` (confirmation en
  deux temps avec montant et reste disponible), et la remise en concurrence (`consult_list|create|offers|award|abandon`, attribution
  et abandon confirmés). Il ne crée pas l'accord-cadre ni ses conditions et ne signe rien : cela reste à l'écran.
- **Chorus Pro et SuperPDP** : la pièce jointe d'une facture cite l'accord-cadre d'un subséquent (`mentionMarche`).
- **Pas encore fait** : libellé propre aux bons de commande.

### Espace public de dépôt des offres (ACT)

Une entreprise consultée reçoit un **lien personnel, sans compte** (`/depot/<jeton>`,
`src/pages/DepotOffres.tsx`, route publique hors `ProtectedLayout`) et y remet son offre
par **saisie en ligne** (montant de base HT, options, variantes, délai, observations),
**bordereau chiffré** (Excel ou ODS) ou **fichiers**. Génération du lien, panneau
« Dépôts des entreprises » (phase Offres) et réglages vivent dans le module ACT
(`src/components/act/{InviterDepotDialog,DepotsRecusPanel,DepotSettingsDialog,DepotIntegration}.tsx`,
`src/hooks/useConsultationDepot.ts`). Migration : `supabase/migrate_consultation_depots.sql`
(`consultation_depot_settings`, `consultation_depot_invites`, `consultation_depots`, hors
`SYNC_TABLES`).

**Trois conditions, revérifiées à CHAQUE appel** (`server/consultationDepot/eligibility.ts`,
côté cabinet comme côté portail) : plan **Enterprise** ; **marché privé** (`is_public_client`
faux : en marché public la remise dématérialisée passe par un profil acheteur, que ce portail
ne remplace pas) ; **espace de stockage externe actif** (`external_storage_connections`).
Perdre l'une d'elles ferme les liens déjà émis (503 neutre côté entreprise, qui ne
voit jamais ni le plan ni la configuration) sans rien supprimer ; les remises déjà reçues
restent lisibles par le cabinet.

- **Aucun octet d'offre dans Supabase.** `server/consultationDepot/storeDepotFile.ts` reprend la
  mécanique de `storeBusinessFile` SANS sa branche Supabase : un drive en panne fait échouer
  le dépôt en 502, jamais de repli. Rangement :
  `<racine>/<code> - <affaire>/Consultation/<Lot xx - titre | Tous lots>/<entreprise>/<AAAA-MM-JJ> - <fichier>`.
  Le fichier transite par le serveur (mémoire, `multer`), le fournisseur n'acceptant qu'un `Buffer`.
- **Formats** : PDF, Word (`.docx`), Excel (`.xlsx`), ODS et ODT, **rien d'autre** (ni DWG ni DXF,
  ni formats à macros, ni anciens binaires). Plafonds : 25 Mo par fichier, 100 Mo et 10 fichiers par
  dépôt (`src/lib/consultationDepot.ts`, partagé écran / serveur). Le contrôle se fait sur les
  **octets** (`fileRules.ts` : en-tête PDF, annuaire central des archives ZIP, entrées de macros
  ou de programmes refusées, type ODF vérifié), jamais sur le nom ni le type MIME annoncés.
- **Le jeton n'existe que dans le lien** : la base ne garde que son SHA-256 (`tokens.ts`). Il n'est
  donc rendu qu'une fois ; « renvoyer le lien » en crée un nouveau et révoque l'ancien. Un jeton
  mal formé, inconnu, révoqué ou expiré donne la même réponse 404. Expiration = date limite + 14 jours
  (90 jours sans date limite), repoussée si la date limite recule, jamais raccourcie.
- **Un dépôt n'écrase jamais l'offre.** Il arrive dans `consultation_depots` (zone d'attente,
  versionnée, horodatée, empreinte SHA-256, accusé de réception par e-mail) et l'architecte
  l'intègre explicitement, avec aperçu de l'effet : saisie → `src/lib/consultationDepotApply.ts`
  (testé : base dans `Offre.montant_base`, options et variantes en lignes de négociation au prix
  d'ouverture, tours intacts) ; bordereau → l'import existant du DPGF / BPU (`OffreImportDialog`,
  `fichierInitial`) ; acte d'engagement → la lecture existante du formulaire (`RecapActe`,
  `lireActeDepuisBuffer`). L'intégration se fait dans le navigateur (le document de la consultation
  est enregistré par `ACTModule`) ; la route (`POST /api/depots/:id/integrer`) ne fait que constater.
- **Hors délai = signalement, jamais refus.** `hors_delai` est posé à la réception ; le retrait par
  l'entreprise n'est possible qu'avant la date limite.
- **Plis scellés (option)** : tant que `sealed` et que la date limite n'est pas atteinte
  (`plisScelles`), le cabinet voit qu'une remise existe sans nom de fichier ni contenu ; ouvrir,
  intégrer, rejeter et analyser répondent 423 ; le scellement ne peut plus être levé ni la date
  avancée. Un scellement exige une date limite.
- **Statut « Offre déposée »** (`actEntreprises.ts`, `depot_recu_le`) se déduit des remises à
  traiter et n'est JAMAIS enregistré dans la consultation (le tableau lit une vue, `patch` repart
  de la source).
- **Montants probables** (`POST /api/depots/:id/analyser`, `src/lib/depotMontants.ts`,
  `server/consultationDepot/analyse.ts`) : lecture du texte (PDF, Word, tableur, ODT) et repérage
  par règles des montants en euros, sans modèle ni coût ni OCR ; le texte n'est pas tronqué (le total
  d'un devis est à la fin). Une SUGGESTION confirmée d'un clic, jamais appliquée seule.
- **Limiteurs** (`rateLimit.ts`) : `depotReadLimiter` / `depotWriteLimiter` par IP, réglables par
  `DEPOT_READ_LIMIT` / `DEPOT_WRITE_LIMIT` (les tests les relèvent).
- **Pièces du DCE** : le portail propose d'office à chaque entreprise les pièces de
  `consultation.dce_documents` qui la concernent (`tous_lots` ou l'un de SES lots, même règle
  `piecesDeEntreprise` que le message d'envoi du DCE) avec les fichiers de l'affaire rattachés
  (`GET /api/public/depot/:token`, champ `dce`, section « Dossier de consultation (DCE) » de la page).
  Aucune migration, rien à cocher. Le téléchargement (`.../pieces/:docId`) n'accepte qu'un fichier de
  ces pièces ou une pièce complémentaire cochée dans les réglages (`published_document_ids`, visible
  par toutes les entreprises) : un fichier du DCE d'un autre lot est refusé (404).
- **Tout le dossier en une archive** (`GET /api/public/depot/:token/dossier.zip`,
  `server/consultationDepot/dossierZip.ts`, testé) : le bouton « Télécharger tout le dossier en une fois (zip) » de
  la page rassemble EXACTEMENT ce que l'entreprise peut déjà télécharger pièce par pièce (pièces du DCE de ses lots,
  documents publiés, sans doublon), un dossier par pièce (« Documents complémentaires » pour les publiés), accents
  conservés et noms assainis (`segmentArchive`, `cheminsUniques`). Les liens externes (https seulement) vont dans
  `Liens externes.txt`, un fichier illisible dans `Fichiers non ajoutés.txt` : il n'arrête pas l'archive. Construite
  EN MÉMOIRE, donc bornée : 150 Mo et 300 fichiers (413 au-delà, jamais d'archive tronquée), 2 constructions
  simultanées (503 + `Retry-After`) et un limiteur dédié `depotZipLimiter` (`DEPOT_ZIP_LIMIT`, 10 par 15 min et par
  IP). Mêmes gardes que les autres routes (jeton, plan, marché privé, stockage). Le bouton télécharge par `fetch` pour
  afficher l'erreur en clair au lieu d'une page JSON. Les pièces générées à l'envoi (RC, CCAP, acte d'engagement) n'y
  sont pas : elles ne sont jointes qu'au mail. Le contexte porte `dossier_zip` (nombre et taille connue), absent
  quand il n'y a aucun fichier.
- **Visite de site sur la page** (`visite` du contexte, lue dans `consultation` : `creneaux_visite`, `visite_site`,
  `visite_creneau_id` de l'entreprise) : son créneau, à défaut les créneaux à venir à choisir, avec lieu et consignes.
  Les dates restent celles du chantier, sans fuseau. Une entreprise ne voit jamais les créneaux ni les noms des autres.
  **Une visite échue n'est jamais montrée** (`visiteEchue`, `creneauCommence`, `actVisites.ts`, heure de Paris) : le créneau
  affecté disparaît à la fin de son jour, un créneau proposé dès son heure ; `confirmable` devient faux à l'heure de la visite.
  **Confirmer ma présence** (`POST /api/public/depot/:token/visite/confirmer`) pose `visite_confirmee_le` sur
  l'INVITATION (`consultation_depot_invites`), jamais dans la consultation : l'architecte reste maître du pointage
  (`visite_presence`). Une notification part au cabinet, la liste des liens l'expose.
- **Additifs au DCE** (`consultation.dce_revisions`, jsonb ; `src/lib/dceRevisions.ts`, testé ; `act/DceAdditifPanel.tsx`
  sous les pièces du DCE) : « Publier une modification » consigne QUELLES pièces ont changé (indice lu sur la fiche du
  document, modifiable) et le motif ; elle ne touche à aucun fichier (mettre d'abord le document de l'affaire à jour).
  Sont à prévenir (`entreprisesConcernees`) les seules entreprises qui ONT REÇU le DCE (`dce_transmis_le`, les autres le
  recevront à jour), qui répondent, et dont un lot (ou tous) est touché. Envoi = mode `additif` de `DceEnvoiGroupeDialog`
  (message unique, un mail par entreprise) : seuls les fichiers des pièces modifiées sont joints, le tableau d'indices
  reste complet, ni pièces du marché ni NOUVEAU lien de dépôt (créer un lien révoquerait celui que l'entreprise a déjà).
  `notifiee_a` / `notifiee_le` évitent les renvois ; l'écran suit « prévenues / confirmées ». **Lien « j'ai bien reçu »** :
  `POST /api/projects/:id/depot/additifs/:revisionId/liens` rend un lien SIGNÉ par entreprise (HMAC sans état,
  `server/consultationDepot/accuseAdditif.ts`, clé `MAIL_ENCRYPTION_KEY` avec séparation de domaine, 180 jours) vers
  `GET /api/public/additif/accuse/:ticket` : page HTML sans script où le lien ne fait qu'AFFICHER, la confirmation est un
  POST (un anti-virus de messagerie qui ouvre le lien ne confirme donc rien). L'accusé est écrit dans
  `consultation_additif_accuses` (migration `supabase/migrate_consultation_additif_accuses.sql`, index unique : le premier
  accusé fait foi), PAS dans la consultation, pour ne pas être écrasé par l'enregistrement automatique de l'écran. Le
  ticket ne vaut que pour la consultation de SON cabinet (l'affaire est relue avec `tenant_id`). La page de dépôt liste
  les additifs de l'entreprise (`additifs` du contexte) avec la date de son accusé, sans ceux des autres lots.
- **Quantités des entreprises** (colonne « Qté entreprise », `src/lib/quantitesEntreprise.ts`, testé) : une entreprise peut chiffrer
  sur d'autres quantités que le DPGF ou le DQE. Elles vivent dans l'OFFRE (`OffreDocument.quantites`, article -> quantité, et
  `quantitesAcceptees`, jsonb de `dpgfs.offres` / `bpu_data.offres`, aucune migration, les routes d'offres enregistrent le corps tel
  quel) : le document n'est JAMAIS modifié. Seules les quantités qui DIFFÈRENT du document sont gardées (absence = même quantité) ;
  l'alerte n'a AUCUN seuil, la moindre différence compte « à la virgule près » (`quantitesDifferent`, seul le bruit flottant est
  écarté). Un poste sans quantité au document n'est pas comparé : pas de colonne utile sur un BPU pur, mais le DQE (bordereau avec
  quantités estimatives) et le DPGF en profitent. **Deux bases** au choix (`consultation.base_quantites`, jsonb, bouton du comparatif) :
  `moe` (défaut : quantités du maître d'œuvre, SAUF celles que l'architecte a acceptées pour cette entreprise) ou `entreprise`
  (les quantités de chaque entreprise). La base pilote le total et le rang du comparatif (`construireLotQuantites`) ET le
  `montant_base` des offres « poste par poste » que lit l'analyse (`totalPostesLot`, recalculé par l'effet de lecture quand la base
  change) ; les deux totaux restent lisibles sous chaque total. **Accepter une quantité ne modifie que l'offre** : case par poste
  dans le panneau « Quantités modifiées par les entreprises » (trié par effet en euros, écart, effet total) ou « Retenir » dans la
  saisie poste par poste. Saisie : colonne « Qté entreprise » de `OffrePostesDialog`, import du bordereau (`OffreImportDialog` reprend
  la quantité du fichier quand elle diffère), `set_postes` du MCP (`quantite` par poste). `repartirSaisie` pose la quantité dans l'offre
  qui porte déjà le prix de l'article (à défaut « Saisie manuelle ») et ne touche aux quantités enregistrées que si l'appel en fournit.
  **Export et comparatif enregistré** : `versComparatif` / `comparatifDepuisOffres` prennent la base (`quantitesOffre.ts`, module
  SANS dépendance, pour ne pas fermer de cercle avec `comparatifPrix.ts`) : les montants par article et le sous-total suivent la base,
  et chaque article porte `ecartsQuantites` (quantité, acceptée ou non, P.U.). L'export Excel du comparatif
  (`generateComparatifExcel`) dit la base dans le sous-titre, ajoute « Qté document » et « Qté entreprise » à la feuille d'une
  entreprise qui a changé des quantités (les autres feuilles sont inchangées) et une feuille « Quantités modifiées » (écart, P.U., effet
  HT, acceptée, du plus lourd au plus léger : `lignesEcartsQuantites`) ; sans écart, le classeur est celui d'avant.
  **Quantités à confirmer** (`src/lib/quantitesConfirmation.ts`, testé ; migration `supabase/migrate_consultation_quantites_reponses.sql`) :
  le bouton « Demander confirmation aux entreprises » du panneau des écarts ouvre `DceEnvoiGroupeDialog` en mode `quantites`
  (une entreprise par ligne, seulement celles qui ont des écarts NON acceptés ; `ContexteEnvoiDce.quantites`, jeton `{{quantites}}`,
  modèle `MODELE_*_QUANTITES`, aucune pièce jointe, un nouveau lien de dépôt personnel qui remplace le précédent). Chaque envoi réussi
  pose `quantites_demandees_le` sur l'entreprise (`marquageEnvoi`) : c'est ce drapeau qui ouvre la section « Quantités à confirmer » de
  `/depot/:token` (`quantites` du contexte, calculé côté serveur par `server/consultationDepot/quantitesAConfirmer.ts` depuis le DPGF,
  le BPU/DQE et SES offres : jamais les prix ni les quantités des autres). L'entreprise répond poste par poste (reprend le dossier,
  maintient la sienne, propose une autre) par `POST /api/public/depot/:token/quantites` : la réponse est écrite dans
  `consultation_quantites_reponses` (une ligne courante par `(invite_id, ligne_id)`, la dernière remplace la précédente, postes
  validés contre ceux réellement à confirmer, quantité positive ou nulle) et le cabinet est notifié. Elle ne change JAMAIS l'offre :
  `GET /api/projects/:id/depot/quantites/reponses` alimente la colonne « Réponse » du panneau et le bouton « Appliquer les réponses »
  (`appliquerReponsesQuantites` dans `ACTModule`, via `quantitesApresReponses` puis `enregistrerSaisie` : seule l'offre bouge, les
  acceptations sont conservées). « Maintient » n'a rien à appliquer.
- **Questions des entreprises** (`POST /api/public/depot/:token/questions`, `src/lib/depotQuestions.ts`, testé ;
  migration `supabase/migrate_consultation_depot_questions.sql`) : la question arrive dans la boîte de réception
  `consultation_depot_questions` (jamais publiée d'office, jamais dans la consultation par la route), 2000 caractères
  au plus, 20 par entreprise, lot contrôlé, refusée après `consultation.date_limite_questions` (jsonb, réglée sous
  « Questions / Réponses »). **Chaque question prévient aussi PAR E-MAIL** les personnes de l'affaire (membres et administrateurs ; SMTP du cabinet, repli plateforme ; `envoyerMailQuestion`, `server/consultationDepot/notifications.ts`, texte de l'entreprise échappé, meilleur effort : une panne SMTP ne fait jamais perdre la question), en plus de la notification dans l'application. `ACTModule` reprend chaque question dans `consultation.questions` à l'ouverture et au
  retour sur l'onglet, par IDENTIFIANT (rejouable, `questionsAReprendre`) ; supprimer une question reprise la retire
  aussi de la boîte (`DELETE /api/projects/:id/depot/questions/:id`), sinon elle serait reprise. La réponse, saisie
  dans l'ACT, FAIT FOI et s'affiche sur la page de l'entreprise ; la case « Réponse communiquée à toutes les
  entreprises du lot » la rend publique SANS le nom de l'auteur, aux seules entreprises du lot visé (à toutes si la
  question est générale). **Diffusion par mail** : bouton « Diffuser par mail » d'une réponse publique, mode `reponse`
  de `DceEnvoiGroupeDialog` (message unique, un mail par entreprise du lot, auteur de la question compris, aucune
  pièce jointe) ; `diffusee_a` / `diffusee_le` sur la question évitent de renvoyer à qui l'a déjà reçue, une
  entreprise ajoutée ensuite reste à prévenir (`entreprisesDeLaReponse`, `marquerDiffusee`).
- **Dossier partagé** (bouton « Ajouter un dossier (zip, lien) » de la fenêtre d'envoi du DCE,
  `act/DossierPartageDialog.tsx`, logique pure `src/lib/dossierPartageMail.ts`, testée) : un zip ou autre
  fichier téléversé (`POST /api/documents`, 50 Mo au plus, catégorie DCE, rangé dans les documents de l'affaire),
  un document déjà dans l'affaire, ou un lien externe (https seulement). Chaque élément devient une pièce de
  `consultation.dce_documents` marquée `partage: true` (+ `liens_externes: [{ libelle, url }]`, jsonb, aucune
  migration), rattachée aux lots de l'entreprise (aucun lot = tous les lots). Une pièce `partage` **ne part jamais
  en pièce jointe** (limite de 25 Mo) et n'entre pas dans le tableau d'indices : `ACTModule` la retire de
  `dcePieces` et la passe à part (`dcePartages`). Le portail la rend comme n'importe quelle pièce du DCE
  (téléchargement par la route `pieces/:docId`) et rend ses liens dans `dce[].liens` : **jamais crus tels quels**,
  `assainirLiensExternes` ne garde que `https:` (libellé 200 caractères, 20 liens au plus), et une pièce qui n'a
  que des liens reste affichée. Le message cite le bloc « Dossier partagé » (inséré avant « Nous restons à votre
  disposition », retiré avec « × » qui retire aussi la pièce du DCE) ; sans espace de dépôt disponible, un
  avertissement rappelle que seuls les liens externes sont accessibles. Seuls les éléments ajoutés pendant CE
  message sont retirables ici.

### Documents du marché (ACT, phase Critères)

Sous les critères et pièces administratives, `MarcheDocumentsPanel.tsx` génère le
règlement de consultation, le CCAP (marché privé, renvoi à la norme NF P 03-001
et non au sigle CCAG, valeurs par défaut de la norme) et l'acte d'engagement.
Réglages dans `consultation.marche` (jsonb, sans migration), contenu pur dans
`src/lib/actMarche.ts`, rendu PDF/Word dans `actMarcheExport.ts`. Un champ vide
reste en pointillés, jamais inventé.

**L'acte d'engagement est un formulaire PDF unique** (`actEngagementForm.ts`,
champs `ae_*` stables : ne pas les renommer sans changer `AE_FORM_VERSION`),
rempli par chaque entreprise. `champsDepuisPdf` (`actEngagementImport.ts`) le
relit, `lireActeFormulaire` l'interprète en signalant les anomalies sans les
corriger, `appliquerActeAuxOffres` (`actEngagementApply.ts`) le verse dans la
consultation : entreprise rapprochée par SIRET (fiche contact) puis par nom,
sinon créée ; offre du couple lot x entreprise mise à jour sans doublon, notes,
conformité et négociations intactes. L'aperçu de l'effet précède l'import.

### Marchés de travaux constitués depuis l'ACT (phase « Marchés »)

Dernière étape d'ACT, après l'attribution : `MarchesPhase.tsx` liste un marché par lot attribué
(`consultation.attributions`) et constitue la ligne `marches_entreprises` correspondante
(`supabase/migrate_marches_act.sql` : `act_lot_id`, `act_entreprise_id`, `contact_id`, `offre_snapshot`,
`statut_signature` `a_constituer | a_signer | signe`, `mode_signature`, `date_signature`,
`acte_signe_document_id`). La création manuelle d'un marché (formulaire d'OS, RDT) reste possible, sans
consultation : ces lignes n'ont pas d'`act_lot_id` et n'apparaissent pas dans la phase.

- **Constitution idempotente** : `POST /api/projects/:projectId/marches-act` (`server/routes/marchesEntreprises.ts`,
  `tests/marchesAct.test.ts`). Un second appel met à jour un marché non signé, ne duplique jamais (index unique
  TOTAL `(project_id, act_lot_id)`, les NULL des marchés manuels restent libres) et **ne touche jamais un marché
  signé** : si l'attribution change ensuite, l'écran signale l'écart sans rien réécrire. Le POST/PUT générique
  retire ces colonnes du corps (`sansColonnesAct`) : seules les routes de l'ACT les écrivent.
- **Quatre pièces, chacune dans son fichier** (`src/lib/marcheAct.ts`, pur et testé). Le CCAP est UN SEUL pour
  l'opération, jamais par entreprise (`construireCCAP`, réglages de la phase « Critères »). Le CCTP est l'extrait
  du lot (sans prix). Le DPGF est celui du lot aux prix de l'offre retenue, **figés** dans `offre_snapshot` à la
  constitution : un DPGF modifié ensuite ne change pas le marché ; un article absent de l'offre vaut zéro (compté,
  jamais complété par l'estimation du cabinet), les postes ajoutés par l'entreprise sont rangés sous un chapitre
  dédié. L'acte d'engagement est le formulaire PDF existant, prérempli (`valeursActe` : rien d'inventé, un champ
  inconnu reste vide). « Les 4 pièces » livre une archive de quatre fichiers séparés.
- **Signature, deux modes** : papier (dépôt du scan) ou électronique (dépôt du PDF signé). Aucun service de
  signature électronique n'est connecté : le mode est enregistré avec le document déposé (catégorie « Marchés »,
  phase ACT). `POST /api/marches-entreprises/:id/signature` puis `.../signature/rouvrir` ; la date, le mode et le
  document sont validés par le serveur.

- **Attribution = DPGF du marché = situation à 100 %** : une seule lecture du détail (`src/lib/lignesMarche.ts`,
  règle de `totalLotQuantites`), utilisée par `snapshotOffre` / `dpgfDuMarche` et par `lignesDuMarche`
  (`situationDetaillee.ts`). Quantités acceptées figées dans `offre_snapshot.quantites`, postes ajoutés compris,
  options et variantes exclues, article « pour mémoire » compté dès que l'entreprise l'a chiffré, article non
  chiffré à zéro. La remise ou la négociation (montant attribué plus bas que le détail) est une ligne à part
  (`LIGNE_REMISE`) ; en situation, elle suit la part exécutée des travaux et ne se saisit pas. Un montant attribué
  plus HAUT que le détail n'est jamais complété : l'écart s'affiche. Tests : `src/lib/__tests__/lignesMarche.test.ts`.
- **Pas de second marché** : un marché saisi à la main pour le même lot et la même entreprise est repris s'il est à
  zéro ou au même montant, sinon il est renvoyé dans `doublons` et rien n'est créé. Un marché à 0 € est signalé.
- **Rien ne se constitue sans lecture réussie** du DPGF et des offres (seul un 404 vaut « absent ») : sinon les prix
  figés seraient effacés.
- **Agents** : `set_offre` et `set_postes` donnent un montant AVANT remise ; la remise déjà saisie s'y applique
  (`montantsAvecRemise`, copie dans `consultationPostes.ts`, testée contre celle de `src/`).

### Qualifications des entreprises et recherche d'entreprises

`contact_qualifications` (`supabase/migrate_contact_qualifications.sql`) : une ligne par qualification
détenue par une entreprise (Qualibat, Qualifelec, Qualit'EnR, Certibat, RGE, autre), clé d'unicité
(contact, organisme, référence), `source` (`saisie`, `ademe`, `api_entreprise`) et `verified_at`/
`verified_by` pour le contrôle du certificat. Hors `SYNC_TABLES` : rien à propager vers un poste local.
La logique pure (statuts, résumé, SIRET, validation) est dans `src/lib/qualifications.ts`, partagée par
le serveur et l'écran.

**Qualibat n'est PAS interrogé.** Son API (API Entreprise, `certifications_batiment`) est réservée aux
administrations (habilitation DataPass que le cabinet n'a pas), se consulte par SIRET et n'offre aucune
recherche ; l'annuaire de Qualibat n'a pas d'API ouverte et ne doit pas être aspiré. D'où trois sources,
aucune ne valant verdict :

- **Saisie** par l'architecte sur la fiche contact (`ContactQualifications.tsx`), avec « Vérifier sur
  Qualibat » (copie le SIRET, ouvre `QUALIBAT_ANNUAIRE_URL`) puis le bouclier « contrôlée ». **Modifier
  organisme, référence ou dates retire le contrôle** : l'attestation portait sur ce qui était affiché.
- **Import RGE** (`server/rgeLookup.ts`, `POST /api/contacts/:id/qualifications/rge-sync`) depuis les
  données ouvertes de l'ADEME. Il ne couvre QUE les qualifications RGE : une réponse vide veut dire « pas
  de qualification RGE connue », jamais « non qualifiée » (l'écran le dit). Rejouable, jamais d'écrasement
  d'une ligne saisie à la main (seules les lignes `source = 'ademe'` sont mises à jour), cache de 6 h,
  nom du jeu de données surchargeable par `ADEME_RGE_DATASET` (non vérifié contre le service réel).
- **API Entreprise** : prévue dans le modèle (`source = 'api_entreprise'`), non branchée. TODO dans
  ROADMAP.md : demander à Qualibat un accès.

**Statut** (`statutQualification`) : valide, expire bientôt (60 jours), expirée, sans échéance. L'entreprise
est jugée sur sa MEILLEURE qualification (`resumeQualifications`) : une seule en cours de validité suffit
pour attribuer un lot. Pastille dans le tableau ACT (`QualificationBadge`, une lecture groupée
`GET /api/qualifications` par `useQualifications`, jamais une requête par ligne) et règle d'alerte
`qualification_expiree` (`agentAlerts.ts`, délai réglable, 30 jours par défaut) limitée aux entreprises
consultées sur une affaire en cours (`act_data.consultation.entreprises[].contact_id`).

**Recherche d'entreprises** (`GET /api/entreprises/search`, `server/routes/entreprisesSearch.ts`,
`EntrepriseSearchDialog.tsx`, bouton « Rechercher » du tableau ACT) : API publique « Recherche
d'entreprises » (SIRENE) interrogée par le serveur, paramètres validés avant d'être transmis, 30 requêtes
par minute et par personne. Chaque résultat est enrichi, chaque enrichissement étant facultatif (un échec
laisse la liste intacte) : qualifications RGE, libellé NAF (`ref_naf`), fiche contact existante du cabinet
(SIRET normalisé). Ajouter une entreprise crée la fiche (catégorie Entreprise, SIRET, TVA déduite du
SIREN, adresse) puis rejoue l'import RGE ; la consultation n'est modifiée que par « Ajouter à la
consultation », avec un lot facultatif.

### Attestation d'assurance et RGE exigé par un lot

`supabase/migrate_assurance_rge_lots.sql` ajoute l'organisme `assurance` aux qualifications d'une entreprise (`contact_qualifications`, qui porte déjà début et fin de validité, saisie depuis la fiche contact comme Qualibat) et `project_lots.rge_required` (faux par défaut, case « RGE exigé » de `LotsManager`, `PUT /api/lots/:id`). **Une attestation d'assurance n'est pas une qualification professionnelle** : `resumeQualifications` l'ignore, sinon une assurance valide rendrait « valide » une entreprise dont le Qualibat a expiré (pastille de l'ACT, alerte `qualification_expiree`). Lecture dédiée : `resumeAssurance`, et `resumeRge` pour le RGE (`estQualificationRge` : organisme RGE, Qualit'EnR, Certibat, ou « RGE » cité dans le libellé, les domaines ou la référence). Sans date de fin saisie, la validité est inconnue et rien n'est signalé ; une attestation saisie sur la fiche vaut présence pour la règle « sans attestation ». Pour un lot RGE, l'absence de toute qualification RGE EST signalée (c'est le lot qui l'exige) ; l'entreprise vient de la fiche du lot, à défaut du marché du même numéro (`lot_numero`, « 02 » = « 2 »). Instance non migrée : la lecture des lots retombe sur les colonnes d'origine, la règle RGE se tait.

**Valeur de départ de « RGE exigé »** (`rgeExigeParDefaut`, `src/lib/rgeLots.ts`, testé) : coché à la création d'un lot dont le titre cite isolation ou chauffage (hors isolation phonique ou acoustique), par l'application d'un modèle de projet (`TemplateLot.rge_required` l'emporte quand le modèle le porte) et par `POST /api/projects/:id/lots` (sauf valeur envoyée). Même valeur de départ pour les lots importés du CCTP (nouveaux lots par `POST`, lots existants renommés par `PUT /api/lots/:id` : un lot qui passe d'un titre sans RGE à « isolation » ou « chauffage » est coché, une case décochée à la main n'est jamais recochée tant que le titre reste dans la même famille) et pour la liste de lots d'une affaire (`POST` et `PUT /api/projects/:id`, lignes NOUVELLES seulement : `replaceList` reçoit un `forNew`). Toujours modifiable ; un lot existant n'est jamais requalifié autrement que par un renommage. Sans la migration, la création et le renommage retombent sur les colonnes d'origine (`replaceList` a déjà supprimé la liste : il réessaie sans la colonne plutôt que de perdre les lots).

## Objet du marché

`ParametresMarche.objet` (jsonb `consultation.marche`, aucune migration) : saisi dans les sections RC et CCAP de `MarcheDocumentsPanel`
(le texte par défaut, `objetDuMarche()` dans `actMarche.ts`, s'affiche en aide : nature des travaux et lieu, à défaut nom de l'opération).
Il est repris par le RC (article « Objet de la consultation ») et par le rapport d'analyse des offres détaillé (`consultation.objet`).
Modifiable aussi par le MCP (`manage_consultation`, `set_objet`).

### Marchés subséquents d'accord-cadre : titulaires, irrégularités, date limite, récapitulatif (étape 1)

Migrations `supabase/migrate_act_titulaires_journal.sql` (appliquées via le MCP Supabase, avec `act_listing_titulaires_retire_contact_id` : une colonne `contact_id` aurait dû être listée dans `merge_contacts`, le rapprochement avec les fiches se fait par SIRET à la lecture). Tables : `accord_cadre_listings`, `accord_cadre_listing_titulaires`, `act_journal`, toutes à RLS `tenant_isolation` (`tenant_id = my_tenant_id()`), clés composites `(id, tenant_id)`.

- **Contrôle des titulaires** (`src/lib/accordCadreTitulaires.ts`, testé) : listing importé (CSV ou Excel, colonnes entreprise, SIRET, lot, secteur reconnues par alias ; lots et secteurs multiples éclatés ; anomalies listées sans correction). Rapprochement par SIRET (14 chiffres) puis par nom normalisé ; deux SIRET différents ne se rapprochent jamais par le nom ; secteur vide du listing = tous les secteurs. Le SERVEUR relit toujours les lignes du fichier (`server/routes/accordCadreListings.ts`, `POST .../preview` ne crée rien, second import sans doublon). Un listing utilisé par une consultation (`consultation.accord_cadre_listing_id`) ne se supprime pas (409). Écran : `act/TitulairesPanel.tsx` (phase Préparation, avec `consultation.secteur`).
- **Signalements d'irrégularité** (`src/lib/actRegularite.ts`, testé) : `Offre.irregularites[]` (jsonb, aucune migration) synchronisé sur `conforme` et `motif_nc` (`synchroniser`) : tous les lecteurs existants (notation, classement, RAO) fonctionnent sans changement. `avant_irregularite` rétablit l'état d'origine quand plus rien n'est actif. Contrôle automatique à la saisie dans `ACTModule` (non titulaire, hors secteur, pièce tardive) ; un signalement LEVÉ n'est jamais reposé. **Levée = motif écrit d'au moins 10 caractères, journalisée d'abord** (`POST /api/projects/:id/act-journal`, `server/routes/actJournal.ts`) : l'auteur et la date viennent du SERVEUR, jamais de la requête, et si le journal échoue rien n'est levé. `act_journal` est en AJOUT SEUL (trigger `act_journal_ajout_seul`, `pg_trigger_depth() > 1` pour laisser passer la suppression en cascade d'une affaire). Écran : `act/OffreRegularite.tsx`.
- **Pièces d'offre et date limite** (`src/lib/actDateLimite.ts`, testé) : `Offre.pieces[]` (dépôt, signature), fuseau Europe/Paris (changements d'heure gérés), date limite sans heure = 23:59 ; un dépôt pile à la limite est dans les délais ; une date seule le jour dit est « à vérifier », jamais tardive d'office ; une signature postérieure à la limite est tardive. Une pièce tardive reste bloquée tant qu'une décision motivée n'est pas journalisée (`piece_tardive_acceptee` ou `piece_tardive_refusee`). Écran : `act/PiecesOffrePanel.tsx`. Pas encore fait : reprise automatique de `received_at` des remises de l'espace de dépôt. Les levées et décisions sont reprises à la fiche de l'offre du RAO détaillé (`actRaoDetail.ts`).
- **Récapitulatif dynamique** (`src/lib/actRecapitulatif.ts`, SOURCE UNIQUE testée) : statut de chaque lot (attribué, infructueux, à relancer d'après `analyses_lots[lot].proposition_moe`, aucune offre régulière, aucune offre), classement avec le statut de chaque offre (irrégulière et partielle visibles avec motif, sans rang), total retenu HT et TTC (`parametres.tva_pct`), écart à l'estimation des lots attribués. Il réutilise `syntheseRetenues`, `estimationDuLot` et `offresAuPrixCourant`. Même fonction pour l'écran (`act/RecapitulatifPanel.tsx`, recalculé à chaque rendu), la route de lecture `GET /api/projects/:id/act-recapitulatif` (500 sur lecture en échec, jamais un récapitulatif vide) et les exports PDF et Excel (`actRecapitulatifExport.ts`, charte du cabinet).
- Tests : `tests/actListingsJournal.test.ts`, `tests/actRecapitulatif.test.ts`, `src/lib/__tests__/{accordCadreTitulaires,actRegularite,actDateLimite,actRecapitulatif}.test.ts`.

### Régularisations d'offres (étape 2, F3)

Migration `supabase/migrate_act_regularisations.sql` (appliquée via le MCP Supabase) : table `act_regularisations` à RLS `tenant_isolation`, clé étrangère composite `(project_id, tenant_id)` vers `projects`, motif d'au moins 10 caractères, décision exigeant motif, auteur et date. Le trigger `act_regularisations_decision_definitive` interdit de modifier ou supprimer directement une demande acceptée ou refusée.

- **Régularisation ou modification** (`src/lib/actRegularisation.ts`, testé) : seuls `incomplete`, `tardive` et `autre` se régularisent (`estRegularisable`) ; un non titulaire ou un hors secteur est refusé (409 `NON_REGULARISABLE`). `classerChangement(avant, apres)` : des ajouts seuls (poste, pièce) sont une régularisation ; un prix déjà remis modifié ou retiré, une pièce retirée ou un total déjà renseigné modifié sont une modification, qui ne s'accepte jamais comme régularisation (409 `MODIFICATION_NON_REGULARISABLE`). Le SERVEUR classe, jamais l'écran.
- **Cycle** : demandée, réponse reçue, acceptée ou refusée (`transitionPermise`) ; une décision est définitive (409 `DEMANDE_TERMINEE`) et exige un motif écrit. Auteur et dates viennent du serveur. Routes `GET|POST /api/projects/:id/act-regularisations`, `PUT .../:id` (`server/routes/actRegularisations.ts`).
- **Écran** : `act/RegularisationPanel.tsx` (phase Collecte) : choix de l'offre signalée, motif, délai, réponse (déclarée par l'architecte : postes ajoutés, pièces, prix ou total modifiés), décision motivée. Lecture garantie : en cas d'échec, écran d'erreur et aucune écriture. Accepter une régularisation NE LÈVE PAS le signalement : la levée reste le geste journalisé de `OffreRegularite`. Aucun envoi automatique à l'entreprise.
- **RAO détaillé** : l'historique daté de chaque demande est repris à la fiche de l'offre concernée (`sectionRegularisationsRao`, `EntreeRaoDetail.regularisations`) ; l'export relit les demandes et échoue plutôt que de les omettre.
- Tests : `tests/actRegularisations.test.ts`, `src/lib/__tests__/actRegularisation.test.ts`, `src/lib/__tests__/actRaoDetail.test.ts`.
- Pas encore fait : déclaration automatique avant/après depuis les prix de l'offre, section « Régularisations » du RAO synthétique, MCP/agents.

### Offres incomplètes (étape 2, F4)

`src/lib/actCompletude.ts` (testé : `src/lib/__tests__/actCompletude.test.ts`) compare les prix d'une entreprise aux articles de BASE du lot du DPGF de référence (`chapitresDuLot`) : un prix (0 compris) ou « pour mémoire » vaut réponse, un article absent de `OffreDocument.prix` est MANQUANT ; options, PSE et articles de quantité nulle ne sont jamais exigés. Aucune migration.

- **Signalement automatique** (`ACTModule`, effet à côté de ceux des titulaires et de la date limite) : une offre « poste par poste » (`modeEffectif`) qui a au moins un prix mais laisse des postes sans réponse reçoit le signalement `incomplete` (`signaler`, motif citant les premiers postes, `motifIncomplete`). Elle n'est donc ni notée ni classée mais reste visible au RAO ; levée par motif écrit journalisé (même circuit que les autres), retirée d'elle-même quand les postes sont chiffrés. Un signalement levé n'est jamais reposé. **Rien n'est posé ni retiré tant que la lecture du document n'a pas réussi** (`docs.chargement`, `docs.erreur`). Une offre saisie au total, ou sans aucun prix de poste, n'est pas concernée.
- **Valeur indicative** : l'estimation des postes manquants n'est jamais ajoutée au total de l'offre.
- **MCP** : `set_postes` rend `postes_sans_prix` (numéro, désignation) et un avertissement quand une saisie laisse des postes de base sans réponse (`postesSansPrix`, copie dans `consultationPostes.ts`, le paquet n'important rien de `src/`) ; ce n'est jamais un refus.
- Tests : `src/lib/__tests__/actCompletude.test.ts`, `tests/agentConsultationPostes.test.ts`.

### Indices du RAO (étape 3, F5)

Migration `supabase/migrate_act_rao_indices.sql` (appliquée via le MCP Supabase) : table `act_rao_indices` à RLS `tenant_isolation`, clé étrangère composite vers `projects`, indice `^[A-Z]$` unique par affaire, motif d'au moins 10 caractères, trigger `act_rao_indices_ajout_seul` (modification et suppression refusées, sauf cascade d'une affaire).

- **Un seul RAO de travail**, modifié en place. Un indice (A, B, C...) n'existe qu'à la DIFFUSION : `POST /api/projects/:id/act-rao-indices` (motif requis, 400 `MOTIF_REQUIS`). Le SERVEUR relit lui-même le récapitulatif courant (`lireRecapitulatifCourant`, `server/routes/actRecapitulatif.ts`), jamais celui du client, et le fige ; indice, auteur et date viennent du serveur. Refus : 409 `CONSULTATION_ABSENTE`, `AUCUN_CHANGEMENT` (identique au dernier indice), `INDICES_EPUISES`, `INDICE_CONCURRENT` (réservation par insertion, nouvel essai sur 23505).
- **Comparaison en lecture seule** : `GET .../act-rao-indices/comparer?de=&vers=` (défaut : dernier indice contre `travail`), logique pure `src/lib/actRaoIndices.ts` (`comparerRecapitulatifs`, `prochainIndice`).
- **Écran** : `act/RaoIndicesPanel.tsx` (phase Analyse, sous le récapitulatif). Lecture garantie : un échec affiche « Réessayer » et interdit toute diffusion. Confirmation par `useConfirmDialog`.
- Tests : `tests/actRaoIndices.test.ts`, `src/lib/__tests__/actRaoIndices.test.ts`.
- Pas encore fait : RAO détaillé (PDF, Word) re-rendu depuis l'instantané, mention de l'indice dans les exports.

### Sous-critères et rédaction assistée des appréciations (étape 4, F6)

Aucune migration : tout vit dans le jsonb de la consultation.

- **Sous-critères réglés par consultation, jamais codés en dur** : `criteres[].sous_criteres` (`{ id, nom, points_max, bonus_visite? }`, `src/lib/actSousCriteres.ts`, testé). Les barèmes d'un critère totalisent son barème (`controleSousCriteres`, anomalie affichée, rien n'est corrigé en silence). Écran de réglage : `act/SousCriteresEditor.tsx` (phase Critères, sous chaque critère hors prix).
- **Notes** : `Offre.notes_sous_criteres` (clé `critère:sous-critère`, points du mémoire). Les points du critère s'en déduisent (`pointsDepuisSousCriteres`) et sont inscrits dans `notes_criteres` (ou `note_technique` pour la valeur technique) : le classement, les exports et le paquet agents continuent de lire les mêmes champs, `classerOffres` n'a pas changé. Saisie : `act/SousNotesEditor.tsx` (via `AnalyseOffreDetail`). Si la note enregistrée diverge du détail (visite pointée après coup), un « Recalculer » explicite est proposé.
- **Bonus de visite** : `bonus_visite` d'un sous-critère, accordé à l'entreprise qui a visité (`aDejaVisite`, créneau affecté et présence pointée), PLAFONNÉ au barème du sous-critère, tracé comme élément EXTÉRIEUR au mémoire (`mentionBonusVisite`) à l'écran et à la fiche d'offre du RAO détaillé (`actRaoDetail.ts`, champs `visite_creneau_id` et `visite_presence` de `EntrepriseRao`).
- **Rédaction assistée** (`POST /api/projects/:id/act-appreciation`, `server/routes/actAppreciation.ts`, `src/lib/actAppreciation.ts`) : le modèle ne reçoit QUE les notes et les observations saisies par l'architecte, refusées si vides (400 `DEMANDE_INVALIDE`) ; il ne doit rien inventer et ne jamais attribuer le bonus de visite au mémoire. Facturé `tender_ai` (réserve, exécute, règle, remboursement en cas d'échec ; 402 `NO_TOKENS`, 503 sans fournisseur). La route n'ÉCRIT RIEN : la proposition (`AppreciationAssistant.tsx`, libellée « générée par IA, à relire ») est modifiable et n'entre dans `analyse_technique` que sur « Insérer », en s'ajoutant au texte existant.
- Tests : `src/lib/__tests__/{actSousCriteres,actAppreciation,actRaoDetail}.test.ts`, `tests/actAppreciation.test.ts`.
- Pas encore fait : copie de la grille de sous-critères entre consultations, sous-critères dans le RAO synthétique et les exports Excel, MCP/agents (le paquet agents lit les points déjà déduits), appréciation par sous-critère (une seule par critère, versée dans l'analyse technique), interface non vérifiée dans un navigateur réel.

### Relance des lots infructueux (étape 4, F8)

Aucune migration, aucune route : tout se déduit du récapitulatif (source unique) et du listing de l'accord-cadre.

- **Lots proposés** (`lotsARelancer`, `src/lib/actRelance.ts`, testé) : ceux que `construireRecapitulatif` déclare `infructueux`, `a_relancer`, `sans_offre_reguliere` ou `sans_offre`. Un lot attribué ou en cours n'est jamais proposé.
- **Destinataires** : titulaires du lot dans le listing (même secteur que la consultation, sans doublon), rapprochés des entreprises consultées par SIRET puis par nom pour retrouver leurs adresses. Une adresse inconnue reste vide (« adresse à choisir dans les contacts »), jamais inventée. Une entreprise qui a déjà remis une offre sur le lot reste relançable, avec la mention.
- **Aucun envoi automatique** : `act/RelanceLotsPanel.tsx` (phase Analyse, sous les indices du RAO) ouvre `MailComposeModal` prérempli (`construireBrouillonRelance`) pour UN titulaire à la fois, que l'architecte relit, corrige et envoie lui-même ; chaque entreprise ne voit que son message. Sans listing lisible, rien n'est proposé.
- Tests : `src/lib/__tests__/actRelance.test.ts`.
- Pas encore fait : date limite de la nouvelle remise préremplie, lien avec la remise en concurrence (`accord_cadre_consultations`), mémoire des relances déjà préparées, interface non vérifiée dans un navigateur réel.
