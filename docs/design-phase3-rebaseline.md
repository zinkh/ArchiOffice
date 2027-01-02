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

## Lot 3.3 — 2 janvier 2027

Main actualisé à 281910dceed67e20f7352fd3715a40dc84a4e051, changements VISA préservés. PRO : recherche existante, sélection click tactile, redimensionnement sans fermeture, résultats lisibles. ACT : panneau de relance des lots non attribués déjà présent, adaptation compacte sans changement des destinataires ou envoi. DET : filtres des observations nommés, cibles 44 px et commandes export repliables sur plusieurs lignes. Le filtre ouverts seulement existe déjà. Aucun changement de calcul ni de statut. Tests dédiés et comparatifs exacts avant/après encore à réaliser.

## Lots 3.4–3.5

GED : séparation effacement recherche/filtres, tests six configurations. Première CI en échec (hasFilters hors portée), corrigé dans 7b4aeb6 ; nouvelle validation nécessaire. Main 1220c0b préservé. Exports observations et récapitulatif DOE : charte mutualisée déjà présente, compression des flux PDF et retour à la ligne des résumés longs. Aucun changement de données, de calcul ou de qualité des photos. Mesures de poids, pagination réelle et autres familles PDF restent à vérifier.

Suite 3.5 : export générique des modèles : compression et pagination ligne par ligne des paragraphes longs, titres et listes. Proposition PDF déjà compressée. CI précédente verte, deux scénarios GED en échec ; sélecteur regex corrigé et délai matrice porté à 120 s, assertions conservées. Validation nouvelle et contrôle PDF réel requis. Ne pas assimiler export générique aux exports spécialisés CCTP/DPGF/CCAP/RC/AE.

Suite exports spécialisés : CI 53290898276 et Playwright 53290898257 verts sur ce575c0, main 1220c0b. CCTP et actMarcheExport déjà compressés ; activation compression des flux dans proExport (DPGF et estimation), actEngagementForm et actNegociationExport. Pas de modification des tableaux, montants, clauses, images ou formats Excel/Word. Mesures comparatives et contrôle visuel PDF restent nécessaires ; pagination spécialisée non validée par ce changement.
