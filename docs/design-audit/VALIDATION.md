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
