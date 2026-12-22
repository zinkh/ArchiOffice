# Accessibilité UX/UI — recette de clôture de la phase 1

## État de référence
Base de ce lot : main `30ad5b0bf2f1ea3277577171678e842a7e99d5d4` après fusion de #891.
Lots 1.1–1.6 : #875, #876, #878, #879, #881, #882.
Lots 1.8–1.13 : #885, #886, #888, #889, #890, #891.
Le reliquat 1.7/1.14 est dans #883, synchronisée sans réécriture avec main : accordéon mobile, factures et statistiques AO. Les anciennes modifications de la bibliothèque ne sont pas reprises, car #890/#891 ont livré leur remplacement.

## Lot de clôture 1.15–1.17
- Réglages : navigation nommée, état courant, focus visible, noms accessibles des champs cabinet/profil et SMTP ciblés.
- Équipe : taille de cible, contraste de pastille en thème clair et sombre ; droits stagiaires inchangés.
- Administration : table défilante au clavier, en-têtes et actions nommées, filtres.
- Notifications : filtres avec état, noms de composition et actions, réponse refluable.
- Messagerie : nouvelle conversation nommée, focus initial, confinement et retour, sélection des participants exposée, champs et actions nommés.
- Boîte mail : ouverture par bouton natif séparé des actions, filtres nommés, état du volet de recherche.
- Tâches : noms et focus des filtres Kanban.
- Tests synthétiques : navigation équipe selon rôle, sélection et clavier de la nouvelle conversation, retour de focus dans les deux thèmes. Aucune création de conversation ou connexion réelle.

## Conditions de clôture
- [ ] CI et Playwright réussis sur le head final de #883 ; revue et fusion autorisée.
- [ ] CI et Playwright réussis sur le head final du lot de clôture ; revue et fusion autorisée.
- [ ] Rejouer les suites sur main après les fusions, sans modification de données réelles.
- [ ] Recette manuelle 320/360/768 px et zoom navigateur 200 %, clair/sombre : navigation, filtres, modales, tableaux, zones de défilement, actions et absence de perte de contenu.
- [ ] iPad physique et Safari/VoiceOver : PhotoSourcePicker, croquis et ses portails (Échap désélection, sauvegarde), clavier externe, gestes tactiles, rotation, fermeture et retour de focus.
- [ ] Lecteur d’écran desktop NVDA ou équivalent : parcours des tableaux, menus, listes, annonces d’erreurs et états.
- [ ] Vérifier les modales historiques d’administration restantes, les formulaires non ciblés, le déplacement de tâches sans souris et les annonces dynamiques sur les écrans complets. Documenter toute anomalie et corriger avant déclaration de conformité.
- [ ] Réconcilier la campagne globale #870 avec main courant dans une revue distincte ; ne pas fusionner #870 dans ce lot.

La CI Playwright actuelle couvre Chromium desktop/mobile, pas un iPad physique ni une recette lecteur d'écran. Ce document est une recette et non un certificat WCAG 2.2 AA ; aucun résultat manuel n'est présumé acquis.
