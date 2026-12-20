# Catalogue des composants et arbitrages — proposition, non appliquée

Ce document complète DESIGN.md sans le remplacer. Il associe les anomalies confirmées dans les campagnes 03–04 à des familles de composants et à des critères vérifiables. Les états des ateliers de la campagne 06 ne sont pas encore validés. Aucune modification du code métier n'est autorisée par ce document.

## Principes de convergence

- Conserver l'identité Tabler « L'Agence bien tenue » et la densité adaptée à un logiciel métier ; ne pas plaquer un nouveau style générique.
- Une seule palette sémantique par thème, des composants communs plutôt que des copies de classes ; conserver les couleurs de lots AOR et distinguer données métier, états d'interface et actions.
- Garder les écrans denses PRO/ACT/DET/AOR/GED à pleine largeur quand nécessaire et la fiche affaire à deux colonnes lorsque l'espace le permet, une colonne sur téléphone.
- Distinguer largeur des composants et seuil tactile : un contrôle desktop compact n'est pas nécessairement un défaut ; 24 px ou une exception valide pour WCAG 2.5.8, confort 44 px en mode tactile.
- Pas de changement des gabarits d'export ni du shell natif Windows sans recette dédiée.

## Familles à harmoniser

| Famille | Sources / variantes | Proposition | Validation |
|---|---|---|---|
| Bouton principal | .btn-primary, styles en ligne blanc sur --tblr-primary, ConfirmDialog, Invoices, ChantierModule | Introduire un token foreground par thème ; conserver la hiérarchie primaire / secondaire / danger / ghost | Contraste >= 4,5:1 pour texte normal dans les deux thèmes ; focus visible ; états disabled, busy |
| Statut / alerte | SyncStatus, facture annulée, ProSaveBanners, compteurs AOR | Séparer fond, texte et bordure de l'état ; message textuel même sans couleur | Statut accessible ; contraste des textes et composants ; pas de confusion avec actions |
| Carte | .card dans index.css, Card/CardHeader/CardBody, cartes locales | Clarifier deux variantes : standard 8px / 24px, compacte 4px / 16–20px, sous réserve de validation | Cohérence rayon/padding ; titres et actions non tronqués sur mobile |
| Formulaire | Login, FeeDistributionGrid/NumCell, formulaires DET, factures | Associer labels visibles et champs ; dans la grille, nom accessible unique par mission et colonne, unités et erreurs associées | Axe label/select-name ; Tab logique ; validation et erreurs lisibles |
| Fenêtre modale | ModalShell, ConfirmDialog, BottomSheet, modales VISA, DET, facture | Coquille commune pour les formulaires ; conserver la feuille mobile pour choix et navigation ; confirmation de fermeture si saisie modifiée | Nom/rôle, focus initial et rendu, boucle Tab, Échap, gestion dirty/busy, scroll et pied de fenêtre |
| Navigation | PillTabs, ProjectTabBar, AorLayout, Settings | Standardiser la grammaire des onglets et le focus ; distinguer onglets qui changent de panneau et ancres de section qui font défiler | Sélection annoncée, flèches pour vrais onglets, liens/ancres pour navigation, menu Plus tactile |
| Tableau | PRO, DET, FeeDistributionGrid, Invoices, GED | Variantes dense éditable / standard / liste mobile ; en-têtes sémantiques ; boutons d'expansion explicites | En-têtes et noms des cellules, accès clavier, défilement sans masquer les commandes |
| Aperçu de document | ApercuDocumentDialog, GED/ACT | Cohérence des barres d'action et du rôle dialogue ; conserver erreurs et formats non pris en charge | Focus et retour au déclencheur, format non pris en charge, chargement, erreur, navigation pièces |

## Tokens candidats (à arbitrer avec la charte)

| Token sémantique | Clair | Sombre | Justification |
|---|---|---|---|
| primary | #206bc4 | #4d9de0 | Couleur existante |
| on-primary | #ffffff | #1d273b | Contraste calculé 5,30:1 / 5,13:1 ; blanc sur bleu sombre 2,91:1 |
| success-surface | #d3f9d8 | #163c28 | Proposition de fonds d'état |
| success-ink | #176534 | #a7f3b8 | Clair 6,21:1 ; mesurer sombre sur rendu |
| warning-surface | #fff4e6 | #482b16 | Proposition de fonds d'état |
| warning-ink | #9a3412 | #fed7aa | Clair 6,73:1 ; mesurer sombre sur rendu |

Ne pas remplacer globalement les couleurs de graphiques, lots ou exports par ces valeurs. Les couleurs de danger et texte secondaire doivent être testées sur toutes les surfaces réelles, pas seulement sur une palette abstraite.

## Constats sources supplémentaires — à vérifier par interaction

- ChantierModule : modale nouveau compte-rendu rendue avec un div overlay et h3, sans role=dialog ni aria-modal dans la coquille observée ; label date sans htmlFor visible dans le code. Candidat P1 : utiliser ModalShell et association explicite du label.
- Invoices : ligne de groupement par projet tr avec onClick. Candidat P1 : vrai bouton d'expansion, aria-expanded, clavier Entrée/Espace. Ne pas remplacer le groupement desktop par la liste mobile.
- Settings : boutons de navigation visuellement actifs par classes, sans aria-current dans le code observé. Candidat P2 : état actif exposé aux technologies d'assistance ; vérifier si structure onglets ou navigation.
- VISA : rôle dialog présent ; fermeture par voile et croix. Vérifier initialisation du focus, bouclage, restauration et perte de saisie.
- ModalShell : focus initial et restauration présents ; contrôler piège de focus et arrière-plan inerte au clavier. ConfirmDialog possède un gestionnaire Tab et une cible initiale sûre pour suppression.

## Conditions d'acceptation avant fusion des corrections

1. Rapport et choix de tokens validés par le responsable produit.
2. Chaque correctif relié à un identifiant d'anomalie et à un scénario de preuve ; comparer avant/après sur le même viewport et les mêmes données.
3. Pas de nouvelle violation axe sur les scénarios corrigés ; qualifier les exceptions, contrôles incomplets et défauts préexistants.
4. Recette manuelle focus, navigation clavier, zoom, lecteur d'écran, et tactile. La réussite de la capture seule ne vaut pas conformité WCAG.
5. Contrôles métiers inchangés, tests unitaires et E2E verts ; aucun accès ou écriture de production pendant la recette.
6. Baselines de captures approuvées et CI bloquante introduite seulement après validation des références. Les API fictives manquantes doivent rester explicites.


## Campagne 11 — familles de remédiation

Les familles prioritaires sont : tokens contraste (700 configurations axe), boutons/liens nommés (336/22), champs/selects (124/160), ModalShell (54 scènes sans sémantique, 72 séquences Tab non confinées), contrôles imbriqués (18), bibliothèque responsive (2 échecs confirmés), PRO mobile (inspection). Ordre conseillé : contrat des primitives communes → workspace/tableaux → hiérarchie. Les sélecteurs axe et décomptes sont dans [RESULTATS-11.json](RESULTATS-11.json), les maquettes avant/après dans [RAPPORT-11.html](RAPPORT-11.html). Ces comptes se recouvrent, ne sont pas des nombres de bugs distincts.
