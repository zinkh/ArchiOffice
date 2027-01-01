# Phase 3 — ergonomie métier

Référence : `ddbacaf7a14d1c126f66363c32af0a1db41f6eac`. Depuis la clôture phase 2, un commit modifie ProTab, ProjectDetail, traductions, agents-absent et tests PRO. Préserver ces changements.

## Diagnostic statique initial

- Dashboard : trois vues selon le rôle. MyTasksWidget commun : lignes cliquables sans clavier, titre tronqué, lien Voir tout compact. Corriger sans modifier tri, périmètre ni écriture.
- Fiche affaire : composant volumineux, navigation et états hors ligne existants. Auditer les transitions et conserver les URL et droits.
- GED : recherche, filtres et navigation compacte déjà présents. Mesurer le parcours recherche → filtre → document, sans régression de persistance.
- PRO/ACT/DET : réutiliser les fixtures phase 2 ; mesurer accès aux actions, conservation de sélection et retours. PRO a changé depuis la clôture.
- Exports, performance, hors ligne et tablette physique : non évalués à ce stade.

## Recette

Données synthétiques uniquement, aucune écriture réelle. Captures avant/après sur mêmes données, thèmes et dimensions 360/768/1440. Mesurer clics, focus, débordements, erreurs et requêtes. Les captures phase 2 ne sont pas une référence exacte pour les fichiers modifiés depuis. PR unique en brouillon, pas de fusion avant validation. Aucun changement de calcul, permission, API ou schéma.
