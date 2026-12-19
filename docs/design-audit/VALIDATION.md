# Recette graphique ArchiOffice — dossier de validation

Statut : CANDIDAT, aucune validation de production. Base de lecture : 9de6bb94ba4b128cc0e13f8a03101729fd02bc6c.

## Sécurité et exécution
- Ne jamais utiliser un compte ou un tenant réel. Le test design-audit.spec.ts charge les fixtures React existantes via le serveur Vite E2E local et bloque les requêtes hors origine, les mutations et les API non autorisées. Aucun secret métier requis.
- Commande : `npx playwright test e2e/design-audit.spec.ts --project=desktop-chromium`. Le serveur local est celui de playwright.config.ts. Les résultats HTML et captures attachées sont disponibles dans playwright-report/.
- 5 scénarios × 3 tailles × 2 thèmes = 30 captures attendues (pas 30 routes). Les tailles sont 1440×900, 1024×768 et 390×844, avec entrée tactile sur tablette/mobile.
- Scénarios : suivi des candidatures, bilan commercial, planning chantier, enregistrement réunion, enregistrement DET. Les fixtures utilisent les composants réels, mais ne reproduisent pas l'enveloppe complète de l'application.
- Les erreurs JS sont bloquantes dans cette recette. Les dimensions des cibles et les débordements sont des observations à qualifier manuellement, pas des échecs WCAG automatiques.

## DESIGN.md — propositions à fusionner après validation
Conserver le DESIGN.md racine et l'identité « L'Agence bien tenue ». Aucun remplacement de la charte existante dans cette branche.
- Conserver --tblr-bg, --tblr-surface, --tblr-text, --tblr-primary et les deux palettes actuelles. Ajouter --tblr-on-primary (clair #ffffff, sombre #1d273b), --tblr-success-bg/fg, --tblr-warning-bg/fg. Vérifier tous les états réels au seuil 4,5:1 pour texte normal, 3:1 pour grand texte et composants non textuels concernés.
- Inter 14px courant, 24px titre de page, 16px titre de section, 12px libellé secondaire ; JetBrains Mono pour références et codes. Échelle 4/8/12/16/20/24/32px. Contrôles 4px, cartes et fenêtres 8px, bordure fine, ombre réservée à l'élévation.
- Un seul gabarit d'en-tête (contexte cabinet, affaire, titre, action principale) ; variantes liste, fiche, atelier pleine largeur, canevas et formulaire.
- Boutons, champs, cartes, tableaux, onglets, badges, alertes, modales et états (vide, chargement, erreur, lecture seule, désactivé, hors ligne). Réutiliser Card, PillTabs, ModalShell et ConfirmDialog après contrôle de focus et de fermeture. Distinguer couleur de données et couleur d'état.
- Préserver les tableaux métier larges dans un conteneur défilant identifié, sans débordement horizontal de la page. Contrôles tactiles visés à 44px sur chantier ; minimum WCAG 2.5.8 de 24px sous réserve des exceptions prévues.
- Préserver les exports portant l'identité du cabinet, non celle d'ArchiOffice.

## Périmètre restant
Le routeur, les 17 onglets affaire, les 6 sous-onglets PRO, les 7 sous-onglets DET et les modales doivent être parcourus via fixtures supplémentaires. Recenser les routes dynamiques, états, permissions et flags ; ne jamais comptabiliser un scénario non rendu comme vérifié. Tester WebKit iPad, reflow 320px, focus modal, lecteurs d'écran, contrastes et erreurs de formulaire. Ajouter axe-core avec dépendance verrouillée, puis baselines Playwright validées par revue humaine. Le workflow Playwright E2E existant peut lancer cette première recette sur PR ; la protection de main et le contrôle de régression critique sont des étapes après validation, pas des actions réalisées ici.

## Criticité et notation
P0 perte de données ou parcours essentiel bloqué ; P1 accessibilité ou obstacle majeur ; P2 incohérence ou friction ; P3 détail. Note /100 : cohérence 25, accessibilité 25, ergonomie 20, responsive 15, états 15. Ne pas noter une surface sans preuves. Constats statiques prioritaires : contraste du bouton primaire sombre et des badges de synchronisation ; menu hamburger sans nom accessible explicite ; risque de fermeture involontaire VISA ; focus des modales à tester. Références : src/index.css, src/App.tsx, src/pages/ProjectDetail.tsx, src/components/ui/ModalShell.tsx.

## Campagne 02 — résultats vérifiés le 19 décembre 2026
- Workflow [Playwright E2E](https://github.com/zinkh/ArchiOffice/actions/runs/50516705426) : 65 réussis, 37 ignorés. Sur design-audit.spec.ts : 30/30 scénarios réussis, 24 images distinctes (déduplication des deux panneaux d'enregistrement), aucun débordement horizontal global, aucune erreur JavaScript capturée.
- Planning DET : 23 contrôles sous 24 px sur ordinateur, 12 sur tablette et mobile ; respectivement 54, 27, 27 sous 44 px. Ces relevés sont des indices, non des violations WCAG confirmées. Examiner les labels, espacements, zones actives et exceptions.
- ACT suivi : 2 contrôles sous 44 px, aucun sous 24 px. Bilan ACT initial replié : étendre aux états ouverts. Le bouton Quitter l'écran des fixtures d'enregistrement ne relève pas de la production.
- CI TypeScript : échec TS2783 (propriété theme déclarée deux fois dans le rapport), corrigé par 6778b010. Nouvelle validation CI requise.
- Extension ajoutée : login public, catalogue de composants (Card, PillTabs, boutons, champs et tableau), état erreur et lecture seule, ModalShell et ConfirmDialog, bilan ACT ouvert, réglages planning DET. Total attendu : 13 scénarios × 6 configurations = 78 captures. Pas encore exécutées à la date de rédaction.
- Pas de scores globaux ni de baselines approuvées, pas de certification WCAG. Pas de changement de production. La PR reste en brouillon.

## Campagne 03 — exécution et résultats confirmés
- [CI](https://github.com/zinkh/ArchiOffice/actions/runs/50518306320) et [Playwright E2E](https://github.com/zinkh/ArchiOffice/actions/runs/50518306385) réussis sur d8682dd7. 179 tests réussis, 151 ignorés (144 doublons de la matrice audit et 7 autres). Pour la recette graphique : 144/144 scénarios réussis, 139 images distinctes, 0 débordement horizontal global, 0 erreur JavaScript capturée.
- axe-core 4.10.3 : 66 configurations avec au moins une violation, 78 sans violation détectée ; 54 avec vérifications incomplètes (catégorie pouvant recouper les deux précédentes). 54 configurations signalent color-contrast (84 occurrences de nœuds), 12 label (228 nœuds), 4 target-size (4 nœuds), 2 scrollable-region-focusable (2 nœuds). Ce ne sont pas 318 anomalies indépendantes. Les tests de capture réussis ne valident pas la conformité WCAG.
- P1 : bouton primaire sombre blanc/#4d9de0 (2,91:1) ; PRO text-zinc-500 sur fond clair 4,46:1 et sombre 3,24:1 ; bandeau facture annulée 4,45:1 clair et 2,99:1 sombre ; liens connexion sombre 3,37:1 et 2,29:1 ; filtre du bilan AO sombre 2,98:1 ; 2 champs de connexion et 36 champs de grille honoraires sans nom accessible par configuration ; cible Ajouter une tâche au chantier 51,6 × 17,3 px sur desktop avec espace insuffisant (4 configurations). P2 proposé : zone défilante du bilan développé sans focus clavier (2 configurations). Réévaluer en contexte complet.
- Propositions, sans code métier : token on-primary par thème, texte secondaire et danger distincts des couleurs d'état, association explicite des labels, noms accessibles mission/colonne/cotraitant, cible tactile et alternative clavier, régions défilantes nommées et focusables. Conserver la charte existante jusqu'à validation.

## Campagne 04 — routes intégrées (en attente de résultat)
Ajout de `e2e/design-full-pages.spec.ts` : 7 pages réelles × 3 supports × 2 thèmes, 42 captures supplémentaires prévues. Routes /, /projects, /projects/:id, /documents, /invoices, /contrats, /settings. Session Supabase fictive non signée, interceptée uniquement sur placeholder.supabase.co ; aucun accès à Supabase réel. Données de démonstration injectées dans les réponses HTTP locales. Blocage des requêtes externes, service workers, WebSocket et mutations. Toute API inconnue retourne 501 et est recensée dans les diagnostics ; une page sans marqueur de rendu échoue. Une capture avec API manquante ne constitue pas un écran complet validé. Total prévu 186 configurations dont les 144 précédentes. Pas de nouvelle validation avant exécution.
