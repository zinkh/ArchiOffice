---
name: ArchiOffice
description: L'outil de gestion d'un cabinet d'architecture, sobre et précis comme une agence bien tenue.
colors:
  primary: "#206bc4"
  primary-tint: "#e8f0fb"
  canvas: "#f4f6fb"
  surface: "#ffffff"
  surface-sunken: "#f8fafc"
  hairline: "#dce1e7"
  ink: "#1d273b"
  ink-muted: "#5f6d84"
  success: "#2fb344"
  warning: "#f76707"
  danger: "#d63939"
  dark-primary: "#4d9de0"
  dark-primary-tint: "#1a3050"
  dark-canvas: "#182433"
  dark-surface: "#243044"
  dark-surface-sunken: "#1e2d40"
  dark-hairline: "#2d3f55"
  dark-ink: "#c8d3e1"
  dark-ink-muted: "#98a7bd"
typography:
  headline:
    fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1.5rem"
    fontWeight: 700
    lineHeight: 1.25
    letterSpacing: "-0.02em"
  title:
    fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 700
    lineHeight: 1.4
    letterSpacing: "-0.01em"
  body:
    fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.5715
  nav:
    fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 500
    lineHeight: 1.4
  label:
    fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.6875rem"
    fontWeight: 600
    lineHeight: 1.3
    letterSpacing: "0.04em"
  mono:
    fontFamily: "JetBrains Mono, ui-monospace, SFMono-Regular, monospace"
    fontSize: "0.8125rem"
    fontWeight: 400
    lineHeight: 1.5
rounded:
  control: "4px"
  container: "8px"
  pill: "9999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  card: "20px"
  panel: "24px"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.surface}"
    typography: "{typography.body}"
    rounded: "{rounded.control}"
    padding: "6px 12px"
  button-secondary:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "6px 12px"
  button-secondary-hover:
    backgroundColor: "{colors.surface-sunken}"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.ink-muted}"
    rounded: "{rounded.control}"
    padding: "6px 12px"
  button-ghost-hover:
    backgroundColor: "{colors.surface-sunken}"
    textColor: "{colors.ink}"
  button-danger:
    backgroundColor: "{colors.danger}"
    textColor: "{colors.surface}"
    rounded: "{rounded.control}"
    padding: "6px 12px"
  input:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.control}"
    padding: "6px 10px"
  card:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.container}"
    padding: "{spacing.panel}"
  badge:
    typography: "{typography.label}"
    rounded: "{rounded.control}"
    padding: "3px 8px"
  nav-item:
    textColor: "{colors.ink-muted}"
    typography: "{typography.nav}"
    rounded: "{rounded.control}"
    padding: "6px 12px"
  nav-item-active:
    backgroundColor: "{colors.primary-tint}"
    textColor: "{colors.primary}"
  table-header:
    backgroundColor: "{colors.surface-sunken}"
    textColor: "{colors.ink-muted}"
    typography: "{typography.label}"
    padding: "8px 12px"
  pill-tabs:
    backgroundColor: "{colors.surface-sunken}"
    rounded: "{rounded.container}"
    padding: "4px"
  pill-tab-active:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "6px"
    padding: "8px 16px"
  underline-tab-active:
    textColor: "{colors.primary}"
    borderBottom: "2px solid {colors.primary}"
    padding: "8px 16px"
---

# Design System: ArchiOffice

## Overview

**Creative North Star: "L'Agence bien tenue"**

ArchiOffice ressemble au bureau d'un architecte qui a de l'ordre : chaque pièce à sa place, des surfaces claires séparées par un trait fin, un seul bleu pour dire « c'est ici qu'on agit ». L'interface ne cherche pas à impressionner. Elle inspire une confiance tranquille, celle d'un outil qui tient les comptes justes et ne fait pas de bruit pendant qu'on travaille.

La densité est celle d'un outil de production : sidebar de 224 px, en-tête de 56 px, texte courant à 14 px, tableaux larges et nombreux. Les composants sont sobres et précis : bordures d'un pixel, ombres à peine perceptibles, rayons courts, couleurs d'état réservées à l'état. La marque vit dans le détail (petites capitales espacées des en-têtes, anneau de focus bleu pâle, enfoncement du bouton à l'appui), pas dans le décor.

Le thème sombre est le thème par défaut (`theme-provider.tsx`) et le thème clair son jumeau exact : les deux partagent les mêmes jetons `--tblr-*`, redéfinis sous `.dark`. Les préférences système sont respectées : réduction des animations, réduction de la transparence, contraste renforcé.

**Key Characteristics:**
- Une base Tabler : tous les jetons vivent en variables CSS `--tblr-*` sur `:root` et `.dark` (`src/index.css`).
- Un accent unique, le bleu Tabler, sur fond de neutres bleutés.
- Profondeur par traits et surfaces, presque jamais par ombre.
- Inter partout, JetBrains Mono pour les codes et références.
- Thème sombre par défaut, clair à parité.

### Adaptation native Windows, étape 1

Les jetons du frontmatter, les règles web ci-dessous et `.impeccable/design.json` restent la référence de l'application React, PWA et Electron. Le prototype `native/windows-shell` est une adaptation locale aux conventions de Windows, pas une nouvelle identité globale. Il conserve la précision et la densité de « L'Agence bien tenue » par une arborescence, un tableau et des propriétés natives. Les règles CSS, `rem`, rayons et bleu Tabler ne se transposent pas aux contrôles Win32.

La référence de cette adaptation est le code livré (`native/windows-shell/view.cpp`, manifeste Common Controls v6), complété par son README et les captures du workflow Windows. La maquette conceptuelle exprime le périmètre visuel à long terme. La validation automatisée utilise un hôte `IShellBrowser`, avec une fenêtre normale, une fenêtre étroite et un changement de DPI simulé à 150 %. Elle ne remplace pas une recette dans `explorer.exe` sur un poste de travail ni une session manuelle Narrateur.

## Colors

Une palette de neutres ardoise légèrement bleutés, un seul accent bleu franc, et trois couleurs d'état qui ne servent qu'à signaler.

### Primary
- **Bleu Tabler** (`primary`, sombre `dark-primary`) : bouton principal, élément de navigation actif, lien, anneau et bordure de focus, sélection. C'est la seule couleur qui dit « action » ou « ici ».
- **Voile bleu** (`primary-tint`, sombre `dark-primary-tint`) : fond de l'élément de navigation actif, halo de focus de 3 px autour des champs, puces de sélection multiple.

### Neutral
- **Fond d'agence** (`canvas`, sombre `dark-canvas`) : le fond de page, derrière les cartes.
- **Surface** (`surface`, sombre `dark-surface`) : cartes, en-tête, sidebar, menus, champs.
- **Surface en retrait** (`surface-sunken`, sombre `dark-surface-sunken`) : en-têtes de tableau, survol de ligne, piste des onglets, champ de recherche.
- **Trait** (`hairline`, sombre `dark-hairline`) : toutes les bordures et séparations, toujours à 1 px.
- **Encre** (`ink`, sombre `dark-ink`) : texte courant et titres.
- **Encre atténuée** (`ink-muted`, sombre `dark-ink-muted`) : libellés, en-têtes de colonnes, texte secondaire, icônes au repos. En clair, `#5f6d84` plutôt que l'ancien `#6c7a91` : celui-ci restait sous le contraste de 4,5:1 sur blanc et sur `surface-sunken`, or c'est la couleur des petits textes (en-têtes de colonnes, numéros d'articles).

### Status
- **Vert réussite** (`success`), **orange attention** (`warning`), **rouge danger** (`danger`) : pastilles de statut, compteurs, bouton de suppression, messages d'erreur. Jamais décoratifs.

### Data (étiquettes)
- **Palette des étiquettes de la « Base de données »** (`--kb-<couleur>-bg`, `-fg`, `-dot`, définies dans `src/index.css`, claires et sombres) : gris, bleu, ciel, sarcelle, olive, ocre, brique, rose, violet, brun. Ce sont des couleurs de DONNÉES, choisies par la personne pour classer (produits d'un fabricant, par exemple) : elles ne signalent aucun état. Aucune ne reprend le vert, l'orange ou le rouge d'état. Une étiquette s'affiche par `.kb-tag[data-color]` (rayon de 4 px, texte de 13 px), jamais en couleur en dur, et son nom suffit à la comprendre : la couleur ne porte pas seule le sens.

### Named Rules
**The Tabler Source Rule.** Une couleur s'écrit `var(--tblr-*)`, jamais en dur. `bg-blue-600`, `bg-zinc-*` et les hex isolés (environ 150 boutons en `bg-blue-600`, plus de 1 000 surfaces en `zinc`) sont une dette héritée à résorber quand on touche le fichier, pas un modèle à imiter.

**The One Blue Rule.** Un seul bleu d'action par thème. Deux bleus voisins à l'écran (Tabler `#206bc4` et Tailwind `#2563eb`) se lisent comme une erreur, pas comme une nuance.

**The Status Is Not Decoration Rule.** Vert, orange et rouge ne portent que de l'état (payé, en retard, erreur). Les tuiles colorées de `StatTile` et les couleurs de données (graphiques, catégories de recherche) sont la seule exception admise. Les pastilles du « Plan d'actions » de la fiche affaire (`ActionTile`) reprennent la palette des étiquettes (`--kb-*`) pour repérer chaque action d'un coup d'œil ; le partage et l'archivage restent en gris. Les icônes d'actions des lignes de la liste des propositions (`.action-icon[data-action]`, variables `--action-*`) portent une couleur par fonction : relancer ciel, modifier ocre, exporter rose, envoyer bleu Tabler, accepter vert, archiver violet, refuser ou supprimer rouge. Une même fonction garde sa couleur si une autre liste reprend ces icônes, et chaque icône porte un libellé accessible.

### Adaptation native Windows

Le fond utilise la couleur système `COLOR_WINDOW` et les séparateurs `COLOR_3DSHADOW`. Arbre et tableau demandent le thème `Explorer` ; les contrôles communs v6 fournissent les états natifs de sélection, focus, survol et désactivation. Aucune palette Tabler ni promesse de parité avec le thème sombre web n'est imposée à cette vue.

## Typography

**Display Font:** Inter (repli ui-sans-serif, system-ui)
**Body Font:** Inter
**Label/Mono Font:** JetBrains Mono pour les codes, identifiants et références

**Character:** une seule famille neutre et très lisible, qui laisse les chiffres et le vocabulaire du métier porter la page. La hiérarchie vient du poids et des petites capitales, pas du contraste de polices.

### Hierarchy
- **Headline** (700, 1.5rem, interligne 1.25, -0,02 em) : titre de page et chiffres clés des tuiles de statistiques.
- **Title** (700, 1rem, -0,01 em) : titre de carte (`CardHeader`), titre de modale.
- **Body** (400, 0.875rem, interligne 1.5715) : tout le texte courant, les cellules de tableau, les champs. En `rem` pour suivre la taille choisie dans le navigateur.
- **Nav** (500, 0.8125rem) : éléments de la sidebar.
- **Label** (600, 0.6875rem, 0,04 em, majuscules) : en-têtes de tableau, sous-titres de section (`.subheader`), badges, libellés de tuiles.
- **Mono** (400, 0.8125rem) : numéros d'affaire, codes, jetons. Les sigles de mission (PRO, VISA, DET...) et les libellés de navigation restent en Inter, à la taille de leur rangée.

### Named Rules
**The Eleven Pixel Floor Rule.** Aucun texte sous 0.6875rem (11 px). 10 px n'est toléré que dans une pastille de taille fixe (initiales dans un cercle de 20 px).

**The Rem Rule.** Les tailles arbitraires s'écrivent en `rem` (`text-[0.6875rem]`), jamais en `px`, pour suivre le réglage de l'utilisateur.

**The Small Caps Rule.** Les majuscules espacées sont réservées aux libellés de 11 px (en-têtes, badges, sous-titres). Un titre ou un bouton ne passe jamais en majuscules.

### Adaptation native Windows

Segoe UI remplace Inter dans cette seule vue : corps et contrôles à 10 pt, titre à 16 pt semi-gras. Les polices sont recréées à partir du DPI de la fenêtre ; ces points Windows ne sont pas des pixels CSS. La règle web des tailles en `rem` ne s'applique pas à ce code natif.

## Layout

Coquille fixe d'application : sidebar de 224 px (`--tblr-sidebar-w`) à gauche, cachée sous 768 px et remplacée par un tiroir (`MobileNavDrawer`) ; en-tête collant de 56 px (`--tblr-navbar-h`) plus l'encart de sécurité du haut ; contenu sur le fond d'agence. Les cartes se rembourrent de 20 à 24 px, les cellules de tableau de 10 × 12 px, les éléments de navigation de 6 × 12 px. Le rythme suit l'échelle de Tailwind (pas de 4 px).

Sur téléphone, le contenu passe en colonne unique et en cartes (`md:hidden`) là où le bureau montre un tableau ; un tableau trop large défile horizontalement (`overflow-x-auto`, `min-w-full`) plutôt que de tasser ses colonnes. Hauteurs d'écran en `dvh` (ou `svh` sur les pages de connexion), jamais `100vh`. Les encarts de sécurité (`env(safe-area-inset-*)`) rembourrent l'en-tête, les côtés et la barre de raccourcis.

### Adaptation native Windows

Trois volets : arbre projets/phases, tableau documentaire, propriétés en lecture seule. Les largeurs initiales de l'arbre et des propriétés sont respectivement de 230 et 290 unités logiques, réduites selon l'espace disponible ; les séparateurs se déplacent à la souris. Sous 850 unités logiques de largeur, les propriétés quittent le volet latéral et le bouton « Propriétés » alterne avec le tableau dans la zone centrale. Les boutons reviennent à la ligne si nécessaire.

Géométrie, hauteur des lignes, polices et colonnes sont recalculées au DPI Windows. La relecture du catalogue toutes les cinq secondes ne reconstruit pas une vue inchangée ; un changement réutilise les identifiants stables pour restaurer sélection et branches repliées, ainsi que les positions de défilement. Cette continuité ne constitue pas une sauvegarde de disposition entre sessions.

## Elevation & Depth

Système presque plat. La profondeur vient de l'empilement de surfaces (fond d'agence, surface, surface en retrait) et des traits de 1 px ; l'ombre n'est qu'un souffle qui décolle la carte du fond.

### Shadow Vocabulary
- **Souffle** (`--tblr-shadow`, clair `0 1px 3px rgba(29,39,59,.06), 0 1px 2px rgba(29,39,59,.04)`, sombre `0 1px 4px rgba(0,0,0,.3), 0 1px 2px rgba(0,0,0,.2)`) : cartes, en-tête, onglet actif, menus déroulants de `react-select`.
- **Flottant** (`0 4px 16px rgba(0,0,0,.12)`) : listes déroulantes et résultats de recherche qui passent au-dessus du contenu.
- **Halo de focus** (`0 0 0 3px var(--tblr-primary-lt)`) : focus des champs, recherche, sélecteurs.

### Named Rules
**The Hairline First Rule.** On sépare par un trait de 1 px avant de penser à une ombre. `shadow-lg`/`shadow-xl` sont réservés à ce qui flotte réellement (modale, menu), jamais à une carte posée dans la page.

### Adaptation native Windows

La vue n'ajoute pas d'ombre décorative. Les séparateurs système et les états des contrôles communs définissent les limites et la profondeur ; les jetons d'ombre web restent réservés aux surfaces web.

## Shapes

Des angles à peine adoucis : l'outil est précis, pas moelleux.

- **Contrôle** (`--tblr-radius`, 4 px) : boutons, champs, badges, éléments de navigation, menus.
- **Conteneur** (8 px) : cartes (`Card`), tuiles de statistiques, piste d'onglets, modales.
- **Pastille** (cercle) : avatars, compteurs, points de statut.

**The Two Radii Rule.** Deux rayons seulement : 4 px pour ce qu'on actionne, 8 px pour ce qui contient. `rounded-xl` et `rounded-2xl` sortent du système.

**Exception : les images d'inspiration.** Dans la vue Inspiration d'une affaire et dans le catalogue du cabinet, les images et la fiche qui en agrandit une ont un rayon de 16 px, par les classes `.inspiration-image` et `.inspiration-sheet` seulement. Les boutons, champs, menus et fenêtres de ces écrans gardent 4 et 8 px.

### Adaptation native Windows

Arbre, tableau et champ de propriétés gardent les formes fournies par Windows. Les rayons web ne sont pas redessinés sur ces contrôles. Les boutons de la barre d'actions (Actualiser, Ouvrir, Ouvrir dans ArchiOffice, Propriétés, Présentation par défaut, Effacer) sont dessinés à plat, à la manière des commandes d'Outlook : pictogramme Segoe Fluent Icons (Segoe MDL2 Assets sur Windows 10), texte d'accent bleu (#005FB8 en clair, #63A8FF en sombre), grisé quand ils sont inactifs, sans fond ni relief, avec le rectangle de focus Windows. La vue suit le thème clair ou sombre de Windows.

## Components

Sobres et précis : chaque composant se reconnaît à son trait, pas à sa couleur.

### Buttons
- **Shape:** rayon de contrôle (4 px), 6 × 12 px, texte 14 px en 500, icône de 16 px à 6 px du libellé.
- **Primary:** fond bleu Tabler, texte blanc. Un seul par zone d'action.
- **Hover / Focus:** survol par `brightness(1.08)` sous `@media (hover: hover)` seulement, pour ne pas rester affiché sur tablette. À l'appui, le bouton s'enfonce (`scale(0.97)`, `brightness(0.94)`) en 50 ms, puis revient en 160 ms ; neutralisé si l'utilisateur réduit les animations.
- **Secondary:** fond surface, trait 1 px, texte encre ; survol en surface en retrait.
- **Ghost:** transparent, texte atténué ; survol en surface en retrait et texte encre.
- **Danger:** fond rouge, texte blanc, réservé à la suppression.

### Cards / Containers
- **Corner Style:** rayon de conteneur (8 px).
- **Background:** surface.
- **Shadow Strategy:** souffle (voir Elevation & Depth).
- **Border:** trait 1 px.
- **Internal Padding:** 24 px (`CardHeader`/`CardBody`), 20 px pour la classe `.card`. L'en-tête de carte porte une icône dans un cercle de 40 px en surface en retrait, un titre 16 px gras et une description atténuée.

### Inputs / Fields
- **Style:** fond surface, trait 1 px, rayon de contrôle, 6 × 10 px, texte 14 px ; 16 px sur écran tactile pour qu'iOS ne zoome pas.
- **Focus:** bordure bleu Tabler et halo de 3 px en voile bleu, transition de 150 ms.
- **Placeholder:** encre atténuée.

### Tables
- **En-tête:** surface en retrait, libellé 11 px en petites capitales atténuées, trait inférieur.
- **Lignes:** 10 × 12 px, trait entre les lignes, aucun sur la dernière ; survol en surface en retrait à la souris seulement.

### Navigation
- **Sidebar:** surface, trait à droite. Élément de 6 × 12 px, texte 13 px en 500, icône de 16 px. Au repos atténué ; au survol encre sur surface en retrait ; actif en bleu Tabler sur voile bleu, icône comprise.
- **Header:** surface opaque, trait inférieur, souffle ; titre de page 14 px en 600 à gauche, recherche, synchro, thème, notifications et avatar à droite.
- **Fil d'Ariane d'affaire** (`ProjectBreadcrumb`, sous 768 px) : collé sous l'en-tête sur une fiche affaire, « accueil › Projets › numéro et nom › section ▾ ». La section, en bleu Tabler avec un chevron, ouvre la liste des sections : pas de second sélecteur dans la page. Il remplace les onglets d'affaires, réservés à l'ordinateur. Le nom se tronque avant la section.
- **Mobile:** tiroir que l'on referme d'un geste, qui suit le doigt et décide sur le point d'arrivée projeté.

### Pill Tabs
- Piste en surface en retrait, rayon 8 px, 4 px de marge intérieure ; onglet actif en surface, texte encre en 600, souffle ; onglets inactifs atténués.
- Composant `PillTabs` (`src/components/ui/PillTabs.tsx`).

### Underline Tabs
- Barre posée sur un trait inférieur (`--tblr-border`), sans piste ni fond ; onglets de 8 × 16 px, texte 14 px en 500, icône de 16 px ; onglet actif en bleu Tabler (`--tblr-primary`) avec un soulignement de 2 px de la même couleur, icône comprise ; onglets inactifs atténués, encre au survol.
- Composant `UnderlineTabs` (`src/components/ui/UnderlineTabs.tsx`), mêmes entrées que `PillTabs`.
- **Mouvement** (inspiré de `react-native-underline-tabbar`, adapté au web) :
  - **Indicateur** : un seul soulignement de 2 px en `--tblr-primary`, posé en absolu sous la barre ; au changement d'onglet il glisse (`transform: translateX`) et prend la largeur du nouvel onglet (`width`), 200 ms, `ease-out`. Position relue quand la barre ou un onglet change de taille.
  - **Libellé et icône** : la couleur passe d'atténué à bleu Tabler en fondu, 200 ms (`transition-colors`).
  - **Défilement** : sur écran étroit, la barre défile en douceur (`scroll-behavior: smooth`) pour centrer l'onglet choisi.
  - **Premier affichage** : l'indicateur est posé directement sous l'onglet actif, sans glisser depuis le bord.
  - **Réduction des animations** (`prefers-reduced-motion: reduce`) : plus aucune transition, l'indicateur et la couleur changent d'un coup, le défilement est instantané.

### Choisir entre Underline Tabs et Pill Tabs
- **Underline Tabs** : navigation de premier niveau d'une page, juste sous son titre, quand chaque onglet ouvre une vue à part entière (ex. page Appels d'offres : appels d'offres, propositions IA, annonces sélectionnées, veille, attributions). Un seul niveau par page.
- **Pill Tabs** : bascule à l'intérieur d'une vue ou d'une carte, ou second niveau sous des Underline Tabs (ex. onglets de la fiche affaire, sous-vues du chantier, filtres de l'onglet Tâches).
- Ne jamais empiler deux barres du même type : Underline au-dessus, Pill en dessous.
- **Mobile (les deux)** : une seule ligne qui défile au doigt, bord estompé tant qu'il reste des onglets cachés (`.scroll-fade-x`), onglet actif ramené dans la partie visible (`useHorizontalScrollHints`). Jamais de libellé coupé sur deux lignes.

### Sélecteurs et panneaux flottants

- **`Combobox`** (`src/components/ui/Combobox.tsx`) : tout champ de recherche avec liste (contact, entreprise, adresse). Flèches, Entrée et Échap au clavier ; la liste s'ouvre au clic ou à la frappe.
- **`PopoverPanel`** (`src/components/ui/PopoverPanel.tsx`) : panneau posé dans `<body>` par Radix Popover, à utiliser pour tout autre contenu ancré à un bouton (cases à cocher, réglages). Il reste dans l'écran et Échap ne ferme que lui.
- Radix est réservé à ces panneaux. Les fenêtres restent des `ModalShell` (`elevated` quand elles s'ouvrent depuis une autre fenêtre), les menus d'actions des `ToolbarMenu`.

### Espace de travail à onglets

Écran validé le 29/12/2026 pour la revue de projet. À reprendre quand une fenêtre réunit un état, des données à compléter et un document à relire : jamais une seule liste à dérouler.

- **Cadre** : `DialogShell` avec `full` (94 % de la hauteur, 84 rem au plus, plein écran sur téléphone), fond d'agence derrière des cartes en surface. Titre à gauche, état et action d'enregistrement à droite (`actions`), Underline Tabs sous le titre (`tabs`), toujours visibles.
- **Onglets** : quatre au plus, le premier est la synthèse. Chaque repère chiffré porte une couleur d'état (`badgeTone`) : rouge pour ce qui bloque, orange pour ce qui est incomplet, vert pour ce qui est terminé.
- **Synthèse** : « À faire maintenant » d'abord, cinq actions au plus, numérotées, dans l'ordre qui débloque le plus. Une seule porte le bouton principal. Chaque action ouvre l'onglet et l'élément concernés. L'historique est replié en bas.
- **Domaines** : une couleur `--kb-*` par domaine, la même dans la synthèse, les chapitres et l'en-tête du document. Structure brique, enveloppe et thermique ocre, chauffage et plomberie ciel, électricité violet, énergies renouvelables et acoustique sarcelle, VRD olive, sécurité et accessibilité rose, estimation bleu, reste gris. La pastille d'état posée dessus garde un fond de surface et une couleur d'état.
- **Liste et détail** : à gauche les éléments groupés par gravité, à droite le formulaire de l'élément choisi. Sur téléphone, le détail passe sous la liste et vient à l'écran quand on choisit une ligne.
- **Tableau à compléter** : un groupe repliable par lot, avec son avancement et son sous-total. On saisit dans la cellule. Une cellule vide obligatoire est rouge pâle, une cellule à compléter ensuite est orange pâle, avec un texte « Saisir » : la couleur n'est jamais le seul signe. Un filtre garde ses lignes tant qu'on ne le change pas, pour ne pas faire disparaître celle qu'on remplit.
- **Chiffres incomplets** : un sous-total ne s'appelle jamais « total » et ne se compare pas au budget.
- **Document long** : un chapitre à la fois, sommaire à gauche, contrôles et relecture à droite, « Marquer relu et continuer » en bouton principal. L'éditeur ne s'ouvre que sur demande, pour le chapitre affiché. Texte à 16 px, 70 caractères par ligne.
- **Couleur et export** : ces couleurs sont celles de l'écran. Les documents exportés gardent la charte sobre du cabinet.

### Badges
- Libellé 11 px en petites capitales, rayon de contrôle, 3 × 8 px ; couleur d'état en fond pâle et texte soutenu.

### Base de données du cabinet : surface épurée (exception)

Exception assumée à « Cards / Containers », « Inputs / Fields » et « Tables », limitée à l'écran `/base-de-donnees` (`src/pages/BaseDeDonnees.tsx`, `src/components/kb/`), pour un rendu dépouillé et vivant dans l'esprit de Coda : la page est une feuille, pas un tableau de bord. Les jetons `--tblr-*`, le thème clair et sombre, les 11 px minimum et les étiquettes colorées restent ceux du système.

- **Pas de cadre ni de carte** : ni `.card`, ni `.tblr-table`, ni bordure autour du tableau. Un filet presque invisible (`--kb-hair`, 9 % du texte) sépare les lignes ; le survol d'une ligne pose un voile (`--kb-wash`, 5 %). Ces deux variables se posent sur `.kb-canvas`.
- **Outils discrets** : filtre, tri, colonnes, recherche et import sont des icônes `.kb-ghost` dans `.kb-tools`, à demi estompées, pleinement visibles au survol, au focus, quand un filtre est actif, et toujours au doigt. La recherche est un champ replié sur son icône qui s'élargit au focus. Aucun bouton plein dans l'écran : « Nouveau » est la dernière ligne du tableau.
- **Tableau** : en-têtes en minuscules de 12 px sans fond (`.kb-table`), cellules sans bordure qui se révèlent en champ au focus, première colonne collante pour le défilement horizontal. Actions de ligne (ouvrir, corbeille, menu de colonne) révélées au survol (`.kb-reveal`).
- **Rayons** : 8 px pour les contrôles fantômes, 12 px pour les fenêtres volantes, au lieu des deux rayons de 4 et 8 px. Les étiquettes gardent 4 px.
- **Mouvement** (ressort par défaut de `MotionConfig`, « Réduire les animations » respecté) : le volet des pages glisse à l'ouverture et à la fermeture, la page ouverte apparaît en fondu léger, une ligne tout juste ajoutée glisse en place, les fenêtres volantes apparaissent par `.kb-pop`. Jamais de cascade à l'ouverture d'une base.
- **Page** : colonne de lecture de 46 rem, titre de 2,5 rem (2 rem au téléphone, malgré la règle des champs à 16 px), volet des pages replié par défaut et mémorisé (`localStorage` `kb:nav-open`, confort seulement).

### Vue Shell Windows

- **Navigation :** arbre natif des projets et phases ; tableau à sélection unique et ligne sélectionnée entière. Colonnes « Document », « Phase », « Type », « Indice », « Version » et « Statut ». Les propriétés présentent les valeurs en texte sélectionnable, dans un champ natif en lecture seule.
- **Actions :** « Actualiser » ou F5 relit le catalogue ; double-clic, Entrée ou « Ouvrir » ouvre le fichier canonique de A:. « Ouvrir dans ArchiOffice » rejoint la ligne Documents existante. Les actions documentaires sont désactivées sans sélection valide ou pendant une requête.
- **Accessibilité :** noms MSAA « Projets et phases », « Documents du projet » et « Propriétés du document, lecture seule » ; contrôles accessibles par Tab/Maj+Tab via le traitement de dialogue Windows. Le bouton d'alternance étroit place le focus dans le volet affiché. Le test de l'hôte vérifie les noms MSAA et le parcours clavier ; il ne constitue pas une validation manuelle Narrateur.
- **États :** une note native indique la vérification, l'ouverture ou l'indisponibilité du client. Les métadonnées absentes restent visibles comme valeurs manquantes, sans valeur métier inventée.

## Do's and Don'ts

### Do:
- **Do** écrire chaque couleur en `var(--tblr-*)` ; les deux thèmes suivent alors sans rien ajouter.
- **Do** utiliser les classes `.btn-*`, `.tblr-input`, `.tblr-table` et les composants `Card`, `PillTabs`, `UnderlineTabs`, `StatTile` avant d'écrire un style à la main.
- **Do** séparer par un trait de 1 px (`--tblr-border`) plutôt que par une ombre ou un fond coloré.
- **Do** garder un seul bouton principal bleu par zone d'action ; les autres en secondaire ou ghost.
- **Do** mettre les survols sous `@media (hover: hover)` et donner à chaque contrôle un retour à l'appui.
- **Do** tester chaque écran dans le thème sombre (par défaut) et le thème clair.

### Don't:
- **Don't** introduire `bg-blue-600`, `bg-zinc-*`, `text-gray-*` ni un hex en dur dans du code neuf : c'est la dette que ce système résorbe.
- **Don't** utiliser `rounded-xl`, `rounded-2xl` ou un troisième rayon, hors des images d'inspiration (16 px, classes `.inspiration-image` et `.inspiration-sheet`).
- **Don't** poser `shadow-lg`/`shadow-xl` sur une carte posée dans la page.
- **Don't** écrire un texte sous 11 px ni une taille en `px`.
- **Don't** employer vert, orange ou rouge pour décorer ; ils signalent un état.
- **Don't** faire apparaître en cascade le contenu des pages de travail consultées plusieurs fois par jour.

### Adaptation native Windows
- **Do** conserver les contrôles communs, couleurs système, noms accessibles et dimensions adaptées au DPI dans `native/windows-shell`.
- **Do** distinguer un résultat dans l'hôte `IShellBrowser` d'une recette dans `explorer.exe` et d'une validation manuelle Narrateur.
- **Don't** étendre l'exception Segoe UI/Win32 aux surfaces React, PWA ou Electron.
- **Don't** présenter la maquette conceptuelle, l'aperçu PDF ou les fonctions de recherche, d'édition, de classement et de conflits comme livrés à cette étape.


## Campagne 11 — règles correctives proposées (20/12/2026)

**Statut : proposition d'audit, non implémentée.** La direction « L'Agence bien tenue », la typographie Inter, l'échelle 4/8/12/16/20/24, les tokens Tabler et les rayons 4/8 existants sont conservés. UI UX Pro Max a confirmé la pertinence d'un dashboard dense et du focus visible ; sa palette et sa composition de portail marketing ne remplacent pas la charte du produit.

- **Couleurs et contraste.** Valider chaque paire composée texte/surface, y compris les états atténués, disabled, liens et badges. Texte courant 4,5:1 ; grand texte et contrastes non textuels significatifs 3:1. L'axe 10 signale 700/1 054 rendus (416 sombre, 284 clair). Ne pas recolorier chaque écran : corriger d'abord les rôles `--tblr-*` partagés, puis les exceptions justifiées. Ne pas adopter de nouveaux hex sans mesure des deux thèmes.
- **Commandes.** Nom accessible indépendant du breakpoint, icône décorative masquée s'il existe un libellé, état sélectionné/pressé/déplié exposé. Cibles ≥24×24 CSS px selon WCAG 2.2 AA et exceptions ; viser 44×44 sur tactile, avec contrôle visuel de la densité. Focus visible et non entièrement masqué par header/footer/assistant.
- **Formulaires/tableaux.** Labels liés aux champs; pour cellules éditables, nom combinant ligne et colonne. Erreur près du champ, groupe d'erreurs accessible, saisie conservée ; distinguer chargement, erreur, vide, succès. Conteneur défilant accessible au clavier quand nécessaire ; pas de bouton dans bouton. 
- **ModalShell.** Généraliser titre lié, `role=dialog`, `aria-modal`, focus initial utile, boucle Tab/Maj+Tab, retour au déclencheur et Échap (confirmation si modifications non sauvegardées). Titre et actions restent visibles, corps seul défile ; mobile plein écran avec safe areas. Les 90 ouvertures analysées montrent 54 sans dialogue sémantique et 72 séquences de huit Tab au moins une fois hors dialogue. Tester l'animation de fermeture et la restauration plutôt que conclure sur un comptage immédiat.
- **Workspace multi-volets.** Calculer la largeur réellement disponible après navigation et non le seul viewport. Bibliothèque : trois colonnes uniquement si le détail peut rester au minimum à 320 px ; tablette deux volets avec classification repliable ; téléphone structure → détail, retour explicite et sélection conservée. Même principe pour PRO : éviter la juxtaposition de deux panneaux illisibles sur mobile. Garder deux colonnes lorsque l'espace le permet.
- **Tableau de bord.** Priorité aux urgences et actions métier, sections secondaires repliables avec accès direct, remplacer empilement de cartes vides par états compacts. Conserver les données utiles et le pilotage dense sur desktop, ne pas introduire d'ornements.
- **Critères de recette.** À chaque lot : 390/1 024/1 440 px × clair/sombre, clavier Tab/Maj+Tab/Entrée/Échap/flèches, axe comparaison à fixture constante, contrastes mesurés, rognage local (pas seulement largeur document), cas denses et erreurs, aucun accès réel. Une assertion Playwright réussie n'est pas une conformité WCAG. Les baselines visuelles deviennent contractuelles après validation humaine des maquettes, pas avant.

Voir [RAPPORT-11.html](docs/design-audit/RAPPORT-11.html) et [RESULTATS-11.json](docs/design-audit/RESULTATS-11.json) pour preuves et lots. Aucun changement de production via cette campagne.
