---
paths:
  - "src/lib/pdfLetterhead.ts"
  - "src/lib/xlsxLetterhead.ts"
  - "src/lib/docxRunningHeader.ts"
  - "src/lib/*Export*.ts"
  - "src/lib/*Pdf*.ts"
  - "server/artifacts.ts"
  - "server/agencyIdentity.ts"
---

# Exports PDF, Excel, Word : charte du cabinet

> Règles extraites du CLAUDE.md racine, sans modification de contenu. Chargées quand Claude lit un fichier correspondant aux chemins ci-dessus.

### Exports PDF et Excel : une seule charte

Tout document produit depuis l'interface porte la charte du cabinet : en-tête
(logo, coordonnées, titre à droite), tableaux en nuances de gris, pied de page
(adresse, SIRET...) et pagination « P1|2 » en bas à droite. La couleur n'est
admise que pour une donnée qui en a besoin (statut d'une réserve, retard).

- **Logo sur la première page seulement.** Le logo (et les coordonnées, le bandeau des cotraitants) ne
  s'imprime que sur la PREMIÈRE page. Les pages suivantes portent un en-tête d'UNE seule ligne : le nom de
  l'agence en texte à gauche, le nom du document à droite, jamais le logo. PDF : `drawAgencyHeader()` dessine
  seul cette ligne dès qu'il est appelé au-delà de la page 1 (`drawCompactHeader`), et `drawAgencyFooters()`
  l'ajoute aux pages restées sans en-tête ; ne jamais redessiner l'en-tête complet après un `addPage()`.
  Excel : `ajouterFeuille()` pose `differentFirst` (première page sans en-tête d'impression, les suivantes
  « agence | document »). Word : `docxSectionChrome()` (`src/lib/docxRunningHeader.ts`) pose `titlePage`
  et les deux en-têtes (complet en première page, ligne réduite ensuite) ; tout nouvel export Word passe
  par lui. Documents d'agent (`artifacts.ts`) : même règle en PDF, en Word et en Excel (ExcelJS, plus
  SheetJS qui n'écrit pas les en-têtes d'impression).
- **PDF** : `src/lib/pdfLetterhead.ts` (`drawAgencyHeader`, `drawAgencyFooters`,
  `tableauGris()` / `TABLEAU_GRIS` pour les tableaux autoTable, `fetchAgencySettings()`
  pour un générateur qui n'a pas les réglages sous la main). Ne plus écrire de
  bandeau coloré ni de « Page i/n » à la main.
- **Excel** : `src/lib/xlsxLetterhead.ts`, sur ExcelJS (chargé à la demande) :
  `ajouterFeuille()` pose l'en-tête, l'entête de tableau, le volet figé et la mise
  en page d'impression (A4 ajusté en largeur, titres répétés, pied avec `&P|&N`) ;
  `exporterListe()` couvre une simple liste. SheetJS (`xlsx`) ne reste utilisé que pour
  LIRE des imports : il ne sait ni styler ni placer une image. Un montant reste un
  nombre dans la cellule (format `FORMAT_EURO`), jamais un texte formaté.
- **Les entreprises consultées** (ACT) sont classées par LOT, en PDF comme en Excel
  (`groupByLot`, `src/lib/actExport.ts`), plus par corps d'état. Une entreprise sur
  plusieurs lots apparaît sous chacun, une entreprise sans lot sous « Sans lot assigné ».
  Le rapport d'analyse des offres et le comparatif sont dans `src/lib/actAnalysisExport.ts`.
  **RAO global** (`generateRAO` sans lot) : page « Entreprises consultées et réponses » (toutes les entreprises, lots
  consultés, DCE transmis, réponse déduite, lots chiffrés), une page de prix par lot (déjà existante), puis page
  « Synthèse des entreprises retenues » (retenue, montant, moins-disant, rang, écart, offres / consultées, total
  retenu). Logique pure testée dans `src/lib/actRaoSynthese.ts` (`actRaoSynthese.test.ts`), aucune migration ; une
  offre non conforme ou partielle ne fait jamais le moins-disant. Le RAO d'un lot reste la seule fiche de ce lot.
  **Mise en page du RAO, du PV d'ouverture et de la synthèse économique** (`src/lib/actMiseEnPage.ts`, testé dans
  `actMiseEnPage.test.ts`, fenêtre `act/MiseEnPageExportDialog.tsx` via `useMiseEnPageExport`) : page verticale ou
  horizontale, avec ou sans saut de page, comme la proposition ; le dernier choix est retenu par document
  (localStorage). Sans choix, l'ancienne mise en page : RAO et PV paysage une page par partie, synthèse paysage d'un
  seul tenant ; le saut de page de la synthèse isole les contrôles de tolérance (TVA, plafond). Sans saut de page, les
  lots du PV s'enchaînent sous un intitulé et les signatures viennent une fois en fin de document. **Un montant ne se
  coupe jamais sur deux lignes** : `euros()` rend une espace INSÉCABLE (U+00A0, pas U+202F, absente des polices jsPDF) et
  les colonnes de montants sont en `cellWidth: 'wrap'`. L'entête du tableau de lot du RAO ne porte que les critères
  autres que prix et technique (leurs colonnes « Note » rappellent le poids), sinon note globale et rang se décalent.
  **Colonnes masquables** : la fenêtre propose aussi les colonnes facultatives de chaque document (`COLONNES`,
  `MiseEnPageAct.colonnesMasquees`) : estimations, évolution, écarts, objectif, décision pour la synthèse ; pièces, total,
  variantes, remarques pour le PV ; DCE, lots chiffrés, écart, conformité, notes, classement, moins-disant, offres pour le
  RAO. Le lot, l'entreprise et le montant de base restent toujours. `colonnesRetenues(ids, masquees)` retire les cellules
  d'une ligne et recale `columnStyles` ; un identifiant inconnu ne masque rien.
  **Réglages propres au RAO** (`MiseEnPageAct.classementConsultes`, `afficherEstimation`) : les entreprises consultées se
  classent par nom (défaut) ou par lot (`syntheseConsultes().parLot` : intitulé de lot en ligne de groupe, une entreprise
  sur plusieurs lots figure sous chacun, « Sans lot assigné » en dernier, comptes sur les entreprises distinctes).
  L'estimation (`estimationDuLot` : `synthese[lot].estimation_pro_base`, à défaut l'estimatif du sous-total du comparatif,
  `ConsultationExport.synthese`) est masquée par défaut ; affichée, elle ajoute « Estimation du lot » et « Écart à
  l'estimation » par offre sur la page du lot, puis « Estimation HT » et l'écart du montant retenu dans la synthèse des
  retenues (total limité aux lots attribués, et seulement si tous ont une estimation).
  **Chapitres du RAO global** (numérotés, `generateRAO`) : 1. Entreprises consultées (nom, lots, DCE transmis) ;
  2. Réponses des entreprises, **toujours sur une page neuve** (2.1 `reponsesParLot` : consultées, offres, ne répondent pas,
  sans réponse, DCE non transmis, lots sans aucune réponse en gras grisé et cités dans la phrase ; 2.2 réponse de chaque
  entreprise) ; 3. Grille de notation (critères et pondérations, formules de la note de prix, technique et globale,
  critères hors calcul signalés) ; 4. Analyse des offres par lot (4.1, 4.2...) ; 5. Synthèse des offres pressenties,
  **toujours sur une page neuve** (anciennement « entreprises retenues »). Les phrases passent par `paragraphe()`
  (mise en lignes sur la largeur utile). Le RAO d'un lot n'a ni chapitres ni grille.
  **Notation par critère** (`src/lib/actNotation.ts`, testé, partagé par l'écran d'analyse, le RAO synthétique et le détaillé) :
  prix = (offre conforme la moins élevée / offre du candidat) x pondération ; valeur technique (`tech`) = `note_technique` sur 100 ;
  tout autre critère = points de 0 à `points_max` (5 par défaut, réglé dans la phase « Critères ») saisis par offre dans
  `Offre.notes_criteres` ; note d'un critère = pondération x points / barème (coefficient = pondération / barème), note globale =
  somme (sur 100 si les pondérations totalisent 100). Une offre non conforme ou partielle n'est ni notée ni classée ; les ex æquo
  partagent le rang. Grille par défaut (prix 60, technique 40) : même résultat qu'avant.
  **RAO détaillé** (`generateRAODetaille`, PDF ou Word, choix « Synthétique / Détaillée » de la fenêtre du RAO global) : contenu construit
  une fois en blocs neutres (`actRaoDetail.ts`, `construireRaoDetaille`, testé sans navigateur) puis rendu à l'identique par
  `actRaoDetailPdf.ts` et `actRaoDetailDocx.ts` (même patron que le PV d'OPR). Plan : 1. présentation (objet, lots, critères, barème,
  estimation si affichée) ; 2. entreprises consultées et réponses par lot ; 3. analyse, un lot par page (classement à l'ouverture et
  montant vérifié, une fiche par offre avec analyse financière, analyse technique, notes par critère, conclusion, pistes d'économie,
  classement après analyse, négociations, propositions de la maîtrise d'œuvre et de la commission, cadre à remplir si elle n'est pas
  saisie) ; 4. synthèse des offres pressenties, toujours sur une page neuve (`pressentiDuLot` : « / » pour une relance ou un lot
  infructueux, sinon l'attributaire, à défaut la mieux classée). Données facultatives de la consultation (jsonb, aucune migration) :
  `Offre.analyse_financiere`, `analyse_technique`, `conclusion`, `pistes_economie`, `notes_criteres` ; `Consultation.analyses_lots`
  (`negociations`, `proposition_moe`, `proposition_moe_texte`, `proposition_commission`) ; saisie dans `act/AnalyseDetailEditors.tsx`
  (bouton « Notes et avis » de chaque offre, volet « Négociations et propositions du lot »). Vertical et un lot par page par défaut.
- **BPU/DQE** (`bpuExport.ts`) : le classeur est aussi un format d'aller-retour que
  `bpuImport.ts` relit. L'en-tête du cabinet y est donc libre (l'import repère la
  ligne d'entête de colonnes, `detectHeader`, pas un numéro de ligne), mais les
  INTITULÉS de colonnes, la colonne A (références `#L1`, `#C1.2`, `A1`...), les lignes de
  lot/chapitre non fusionnées et la feuille masquée `_meta` ne changent pas.
  `src/lib/__tests__/bpuExcelRoundTrip.test.ts` exporte puis relit.
- **Répartition d'honoraires** (`feeDistribution.ts`) : reste une calculette, ses formules
  visent des lignes décalées par l'en-tête, d'où un compteur de lignes tenu à l'écriture.
- **Hors périmètre** : la facture d'abonnement ArchiOffice (`subscriptionInvoice.ts`),
  émise par la plateforme et non par le cabinet, et les exports Word (hors règle de l'en-tête réduit ci-dessus).

### Apparence des documents : thème par cabinet

Chaque cabinet règle l'apparence de ses PDF, classeurs Excel et documents Word dans
`/settings` > Cabinet > « Apparence des documents » (`DocumentThemeCard.tsx`, aperçu en direct).
Le thème vit dans `settings.document_theme` (jsonb, `supabase/migrate_add_document_theme.sql`,
NULL = charte sobre) : `{ police: 'sans' | 'serif' | 'mono', couleurAccent: '#RRGGBB' | null,
logoHauteurMm: 8 à 30, styleTableau: 'gris' | 'filets' | 'accent', piedDePageTexte }`.

- **Le défaut est la charte sobre** (noir, blanc, gris, Helvetica / Arial / Calibri) : un cabinet qui ne
  touche à rien obtient les mêmes documents qu'avant. La règle « couleur seulement pour une donnée » est celle
  de l'architecte fondateur, pas une contrainte imposée aux autres cabinets : ils peuvent choisir un accent.
- **Un seul module** : `src/lib/documentTheme.ts` (pur, aussi importé par le serveur). `normaliserTheme`
  valide tout (vocabulaire fermé, couleur #RRGGBB, logo borné, pied de page sur une ligne) ; le serveur
  (`PUT /api/settings`) n'enregistre jamais que sa sortie, `null` rétablit la charte.
- **Application** : `pdfLetterhead.ts` (`drawAgencyHeader`, `drawCompactHeader`, `drawAgencyFooters`,
  `tableauGris`, `agencyFooterLine`), `xlsxLetterhead.ts` (`ajouterFeuille`), `docxRunningHeader.ts`
  (`STYLES_WORD_ARIAL` lit la police à la construction du Document, `docxSectionChrome`). Un générateur
  qui a les réglages passe par `themeDe(settings)` ; ceux qui ne les ont pas (`tableauGris`, Word) lisent le
  **thème actif**, renseigné par `useSettings`, `fetchAgencySettings` et la carte de réglages
  (`setActiveDocumentTheme`). La pagination « P1|2 » en bas à droite n'est jamais réglable.
- **Pieds de page Word** : le texte passe par `agencyFooterLine`, donc il suit le texte choisi par le cabinet ;
  la police suit `STYLES_WORD_ARIAL`.
- **Documents d'agent** (`packages/archioffice-agents/src/server/artifacts.ts`) : mêmes réglages en DOCX, PDF et
  Excel (police, accent sur le nom du cabinet et les filets, hauteur du logo, entête de tableau, texte du pied).
  Le paquet n'importe rien de `src/` : il a sa copie `packages/archioffice-agents/src/server/documentTheme.ts`,
  et `tests/documentThemeExtension.test.ts` compare les deux sorties (**toute modification de la normalisation se
  fait dans les deux fichiers**). `AgencyIdentity.theme` est lu par `loadAgencyIdentity` ; une instance dont la
  migration n'est pas passée relit sans la colonne plutôt que de perdre l'identité. Un DOCX d'agent ne reçoit une
  police que si le cabinet en a choisi une autre que la sans empattement : le défaut n'en fixait aucune.
- **PDF Chromium** : seul le **dossier de références** reprend le thème, et seulement la couleur d'accent
  (`DossierAgency.accent`, validée `#RRGGBB` avant d'entrer dans le CSS) ; sans choix du cabinet l'accent
  d'origine `#b2242a` reste. Sa police (Source Sans 3 embarquée) et sa mise en page ne changent pas. Les
  **panneaux d'affichage** gardent leur charte : sans accent, sans pied ni pagination.

### Charte sobre : documents générés, pas l'interface

La préférence de l'architecte pour le noir, le blanc et les gris, la couleur étant
réservée aux données qui en ont besoin, vaut pour les **documents générés** (PDF,
Word, Excel, courriers, exports) et **pas pour le code de l'interface**. L'interface
reste bleue : ses couleurs passent par les jetons `--tblr-*` (`--tblr-primary`,
`--tblr-primary-lt`, `--tblr-surface`...), jamais par des `bg-blue-*` / `text-blue-*`
figés qui ignorent le thème sombre. Les couleurs de statut (vert, ambre, rouge) sont des
données et restent.

### Métadonnées des fichiers générés

Tout PDF, Word ou Excel produit par ArchiOffice porte dans ses propriétés le cabinet et l'affaire
(`src/lib/documentProperties.ts`, testé dans `documentProperties.test.ts`) : titre, sujet (« Affaire 24-012 Nom,
phase DCE (...) »), auteur et société (le cabinet), responsable (l'architecte), mots-clés (affaire, numéro, phase,
maître d'ouvrage, cabinet, OA) et commentaires (nom, adresse, SIRET, ordre des architectes, TVA). Aucune migration :
les colonnes `architect_name` et `oa_number` de `settings` existaient.

- **Branchements** : PDF par `drawAgencyFooters` (complète sans écraser ce que le générateur a posé, comme les
  mots-clés de l'acte d'engagement), Excel par la première `ajouterFeuille` du classeur, Word en enveloppant
  `Packer.toBlob` dans `wordAvecProprietes` (la bibliothèque `docx` n'écrit ni `Company` ni `Manager` : on réécrit
  `docProps`). Tout nouvel export Word passe par lui. Facture, proposition, certificat de paiement : appel explicite.
- **Cabinet et affaire actifs** : `setActiveAgencySettings` (`useSettings`, `fetchAgencySettings`) et
  `useActiveAffaire` (fiche affaire avec sa phase en cours, page Réunions), retirée au démontage.
- **Agents** : `fileProperties` (`agencyIdentity.ts`) pour les DOCX, PDF et Excel de `artifacts.ts`.

## Modèles de documents (façon Zoho, déc. 2026)

- Table `document_models` (`supabase/migrate_document_models.sql`) : un modèle par cabinet et par type (`facture` pour l'instant ; CR de chantier, CR de réunion et rapports viendront), base de galerie (`classique`, `moderne`, `compact`), `config` jsonb, `est_defaut` (un seul par type, index unique partiel), `revision` (409 `DOC_STALE`). RLS `tenant_isolation`.
- Logique pure : `src/lib/documentModels.ts` (`normaliserConfig` ne lève jamais, colonnes obligatoires forcées visibles, conditions de paiement jamais vides ; `choisirModele` : modèle du document, puis défaut, puis « Standard »). Le modèle complète le thème du cabinet (`themeAvecModele`), il ne le remplace pas.
- Routes : `server/routes/documentModels.ts` (lecture pour tous les membres, écriture réservée aux administrateurs, 50 modèles par type au plus).
- Écran : Paramètres > Modèles (`src/components/documents/`), aperçu en direct = vrai PDF jsPDF (`PdfPreviewFrame`), jamais une imitation HTML.
- La numérotation reste hors du modèle (séquences du cabinet).
- **Base « Épuré »** (`epure`, déc. 2026) : reprise de la facture F-2026-24 que le cabinet émettait depuis Zoho Invoice. `config.disposition = 'epure'` fait passer `construireFacturePdf` par `src/lib/invoicePdfEpure.ts` (titre « FACTURE » et solde exigible en tête, logo et cabinet à droite, « Facturer à » / « Expédier à », montants des lignes en TTC, sous-total, total et solde sur fond gris clair, synthèse des taxes, coordonnées bancaires puis conditions ; montants « 1.982,00 » / « €2.378,40 », dates « 18.12.2026 »). Cotes relevées sur l'original, testées dans `invoicePdfEpure.test.ts`. Pied de page sur deux lignes centrées (SIRET, APE, OA, puis `piedDePageTexte` du modèle) et pagination « P1|2 » conservée. Les bases à bandeau ont `disposition: 'bandeau'` ; un modèle enregistré avant reste à bandeau. La ligne « (NF525) … Zoho Invoice » de l'original n'est volontairement pas reprise (certification du logiciel Zoho, fausse pour ArchiOffice). Aucune migration : `base` est un texte libre et `config` du jsonb.
