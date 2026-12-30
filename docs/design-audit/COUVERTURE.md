# Inventaire de couverture — recette graphique

Généré à partir de `src/App.tsx` et `src/lib/projectTabs.ts`. État de la matrice **configurée**, pas résultat d'exécution. Aucun écran complet ne doit être considéré audité sur la seule base d'un composant.

| Route | Élément | Couverture prévue |
|---|---|---|
| `/login` | Login | Page réelle, 6 configurations prévues |
| `/cloud-import-progress` | CloudImportProgress | Non couverte |
| `/register` | Register | Non couverte |
| `/forgot-password` | ForgotPassword | Non couverte |
| `/reset-password` | ResetPassword | Non couverte |
| `/onboarding` | Onboarding | Non couverte |
| `/agency-setup` | AgencySetup | Non couverte |
| `/privacy` | PrivacyPolicy | Non couverte |
| `/terms` | TermsOfUse | Non couverte |
| `/auth/google/callback` | GoogleAuthCallback | Non couverte |
| `/depot/:token` | DepotOffres | Non couverte |
| `/doe/:token` | DepotDoe | Non couverte |
| `/chantier/:token` | ChantierPublic | Non couverte |
| `/` | Dashboard | Non couverte |
| `/projects` | Projects | Non couverte |
| `/projects/:id` | ProjectDetail | Partielle — Composants PRO, AOR, DET, HONOS et GED ; pas la fiche intégrée |
| `/references` | References | Non couverte |
| `/documents` | Documents | Partielle — Aperçu de fichier uniquement |
| `/share-target` | ShareTarget | Non couverte |
| `/proposals` | Proposals | Partielle — Grille et barre de répartition uniquement |
| `/invoices` | Invoices | Partielle — Panneau annulation uniquement |
| `/tenders` | Tenders | Partielle — Suivi et bilan uniquement |
| `/tenders/:id` | TenderDetail | Partielle — Grille honoraires uniquement |
| `/specifications` | Specifications | Non couverte |
| `/specifications/:specId` | Specifications | Non couverte |
| `/base-de-donnees` | BaseDeDonnees | Non couverte |
| `/base-de-donnees/:pageId` | BaseDeDonnees | Non couverte |
| `/team` | Team | Non couverte |
| `/gantt` | Gantt | Non couverte |
| `/previsionnel-honoraires` | HonorairesPrevisionnel | Non couverte |
| `/plan-de-charge` | PlanDeCharge | Non couverte |
| `/calendar` | CalendarPage | Non couverte |
| `/kanban` | Kanban | Non couverte |
| `/partages` | SharedProjects | Non couverte |
| `/contacts` | Contacts | Non couverte |
| `/mailbox` | Mailbox | Non couverte |
| `/templates` | ProjectTemplates | Non couverte |
| `/settings` | Settings | Non couverte |
| `/billing` | Billing | Non couverte |
| `/notifications` | Notifications | Non couverte |
| `/mcp/authorize` | McpAuthorize | Non couverte |
| `/profile` | Profile | Non couverte |
| `/profile/:userId` | Profile | Non couverte |
| `/messages` | Messages | Non couverte |
| `/reunions` | Reunions | Partielle — Panneau enregistrement uniquement |
| `/appels` | PhoneCalls | Non couverte |
| `/ordres-de-service` | OrdresDeService | Non couverte |
| `/contrats` | Contrats | Non couverte |
| `/document_templates` | DocumentTemplates | Non couverte |
| `/temps` | Navigate | Redirection, vérifier destination |
| `/conges` | Navigate | Redirection, vérifier destination |
| `/agents` | Agents | Non couverte |
| `/agents/:id/chat` | AgentChatPage | Non couverte |
| `/agents/:id/edit` | AgentConfig | Non couverte |
| `/agents/alertes` | AgentAlerts | Non couverte |
| `/agents/apprentissage` | AgentLearning | Non couverte |
| `/agents/historique` | AgentHistory | Non couverte |
| `/agents/missions` | AgentMissions | Non couverte |
| `/admin` | RequireSuperAdmin | Non couverte |
| `/admin/tenants/:id` | RequireSuperAdmin | Non couverte |
| `/admin/support` | RequireSuperAdmin | Non couverte |
| `/support` | Support | Non couverte |
| `/maf-declaration` | MafDeclaration | Non couverte |
| `/superpdp` | SuperPDPPortal | Non couverte |
| `/chorus-pro` | ChorusProPortal | Non couverte |

## Fiche affaire

| Onglet | Couverture prévue |
|---|---|
| INFOS | Non couverte |
| TACHES | Non couverte |
| HONOS | Partielle — Grille de répartition partagée (pas note d'honoraires complète) |
| INSPIRATION | Non couverte |
| DIAG | Non couverte |
| CT | Non couverte |
| CSPS | Non couverte |
| PRO | Partielle — Référence DPGF/CCTP/estimation en lecture seule et bandeaux |
| NOTICES | Non couverte |
| ACT | Partielle — Composant aperçu document (bilan AO distinct de l'ACT chantier) |
| VISA | Non couverte |
| DET | Partielle — Planning et panneau enregistrement |
| RDT | Non couverte |
| AOR | Partielle — Navigation et compteurs, contenus fictifs |
| GPA | Non couverte |
| DOCS | Partielle — Aperçu partagé uniquement |
| CORRESPONDANCE | Non couverte |

Les 24 scénarios × 6 configurations = 144 captures planifiées. Les résultats axe-core seront joints à chaque capture si le moteur est installé dans CI. Les violations restent des observations à qualifier avant adoption du seuil bloquant. Les 30 captures antérieures restent les seules attestées au début de cette étape.

## Mise à jour campagne 04
Les 144 captures configurées ci-dessus ont été exécutées avec succès sur d8682dd7 (24 scénarios × 6). Axe-core a détecté au moins une violation dans 66 configurations. Les 42 configurations supplémentaires de pages intégrées (dashboard, affaires, fiche affaire, GED, factures, contrats, paramètres) sont désormais configurées dans design-full-pages.spec.ts ; elles restent à exécuter. Ne pas modifier le statut des pages en « validées » avant vérification du rendu, des marqueurs et des API manquantes. Les autres routes et les 17 onglets de fiche affaire ne sont toujours pas exhaustivement audités.

## Campagne 05
Campagne 04 exécutée : 34/42 rendus validés par marqueur, 8 marqueurs en échec avec captures de diagnostic. API secondaires manquantes dans tous les cas, donc couverture partielle. Les 16 autres onglets affaire sont désormais configurés (96 configurations supplémentaires) en plus de la synthèse INFOS. Le total de la recette passe à 282 configurations prévues. Ne pas considérer les 17 onglets comme audités avant exécution, analyse des API manquantes, états et sous-modules.

## Campagne 06 — sous-modules et formulaires
17 scénarios supplémentaires configurés, 102 captures prévues, soit 384 configurations cumulées. PRO : Lots, DPGF, Estimation, BPU, DQE (CCTP déjà visé au niveau de l'onglet). DET : Observations, Entreprises, OS & situations, Travaux modificatifs, Planning, Photos (Comptes-rendus déjà visé) ; sur mobile, passage par la feuille Plus. AOR : DOE, Réception, Plans (Réserves déjà visé) ; navigation ancre sur desktop et changement de section sur mobile. Modales : création VISA, création compte-rendu et nouvelle facture, sans soumission ; relevés rôle/nombre de dialogues, focus initial, 8 Tab, Échap. Les documents PRO restent en état vide simulé et les API manquantes sont toujours listées. Les 282 configurations de la campagne 05 sont en cours à la rédaction ; ne pas déduire leur réussite du build vert. Les 102 nouvelles configurations ne sont pas encore validées. Catalogue de convergence : [COMPOSANTS.md](COMPOSANTS.md), proposition à approuver avant modifications métier.

## Campagne 07 — paramètres et appels d'offres
Résultat campagne 05 : 276/282 captures réussies, 6 diagnostics Notices (double landmark main). Campagne 06 : 102 nouvelles configurations programmées, résultat non confirmé ; défaut TypeScript du relevé focus corrigé. Campagne 07 : 126 configurations supplémentaires, soit 510 programmées. Paramètres : Cabinet déjà couvert ; Agents IA, RH, Communication, Notifications, Intégrations, Données et RGPD, Stockage et Mon profil ajoutés. Appels d'offres : liste, propositions IA, annonces sélectionnées, veille RSS, veille concurrentielle. Détail consultation MAPA : Aperçu, Documents, Partenaires, Honoraires, Organigramme, Références, Réunions, Note méthodologique. Captures encore partielles si APIs inconnues ou états métier non renseignés. Les autres routes, ACT détaillé, rôles non-admin, états de chargement, erreur, vide, lecture seule et modales restantes ne sont pas exhaustivement couverts.

## Campagne 08 — modules transversaux et VISA
Campagne 06 exécutée : 372/384 scénarios réussis, 12 échecs (Notices et bouton du VISA historique). Ajouts : Gantt, Calendrier, Kanban, Plan de charge, Prévisionnel honoraires, Contacts, Équipe/RH (Équipe, Congés, Suivi du temps, Stagiaires), Boîte de réception, Références, Propositions, Notifications, Messages, Réunions, Affaires partagées, Équipe virtuelle (Agents IA). 15 routes distinctes dont 3 rubriques RH supplémentaires, 18 scénarios. VISA : nouvelle fiche moderne, formulaire historique conservé avec visa fictif. 114 nouvelles configurations, 624 prévues. Les tests de la campagne 07 sont encore en cours au relevé ; les nouvelles configurations ne sont pas déclarées réussies. Prochaine couverture : administration, agents spécialisés, base de données, spécifications, modèles, support, appels, ordres de service, facturation réglementaire, parcours publics et authentification, rôles et états.


## Campagne 09 — écrans spécialisés et accès publics (20/12/2026)

**Résultats corrigés des campagnes précédentes :** campagne 07 : 474/510 configurations d'audit réussies (509 tests réussis, 36 échecs, 517 ignorés avec les tests non-audit) ; campagne 08 : 592/624 (627 tests réussis, 32 échecs, 631 ignorés). Les 30 échecs AO de la campagne 08 sont concentrés sur la liste et ses cinq onglets ; deux échecs portent sur Contacts mobile. La CI type check/tests/build de la campagne 08 est verte. Les 32 diagnostics ne sont pas assimilés à 32 défauts produit.

| Groupe de scénarios ajoutés | Scénarios | Configurations | État au lancement |
|---|---:|---:|---|
| Super Admin : dashboard, détail cabinet, support, refus d'accès d'un admin cabinet | 4 | 24 | Configuré |
| Agents : alertes, apprentissage, historique, propositions de missions | 4 | 24 | Configuré |
| Bibliothèque d'ouvrages : liste, fiche article ; base de données : accueil, fiche page | 4 | 24 | Configuré |
| Modèles de projet et de documents, support, appels, ordres de service | 5 | 30 | Configuré |
| MAF inactive/active, Super PDP et Chorus Pro déconnectés, abonnement, profil | 6 | 36 | Configuré |
| Inscription, mot de passe oublié, réinitialisation avec lien invalide | 3 | 18 | Configuré |
| Dépôt d'offres, DOE, chantier public — accès fictif valide ; deux liens de dépôt invalides | 5 | 30 | Configuré |
| **Total ajouts** | **31** | **186** | **À exécuter** |

Matrice cumulée : 24 scénarios de composants + 111 scénarios intégrés = 135 scénarios × 6 (desktop/tablette/mobile, clair/sombre) = **810 configurations**. Les intitulés de la première table du présent inventaire correspondent au périmètre historique initial, pas à l'état validé actuel. Les scénarios ci-dessus ne sont pas des validations complètes des routes ; les appels secondaires inconnus restent explicites dans les preuves.

Restent notamment : configuration/chat agent avec données, import cloud et partage PWA, onboarding et configuration agence, privacy/terms/auth callback, MCP authorize, profil d'un autre utilisateur, plugins Chorus/Super PDP connectés via fixtures, états denses et erreurs/loading, autres modales, permission fine par rôle, navigation clavier et validation des baselines.


## Campagne 10 — formulaires, parcours et états transitoires (20/12/2026)

| Groupe de scénarios ajoutés | Scénarios | Configurations |
|---|---:|---:|
| Ouverture de modales : affaires/domaines, proposition, AO, contact, OS, appel, modèles document/projet (3 variantes) | 11 | 66 |
| Support : formulaire de nouveau ticket | 1 | 6 |
| Onboarding : les six étapes sans sauver ni terminer | 6 | 36 |
| Ajout de cabinet : choix, création, rattachement, demande en attente | 4 | 24 |
| Import cloud : en cours, erreur ; partage Android : vide, transfert échoué, partage manquant | 5 | 30 |
| MCP : demande invalide et consentement non soumis | 2 | 12 |
| Profil collaborateur, configuration d'agent, conversation fictive | 3 | 18 |
| Chorus Pro / Super PDP configurés mais listes vides | 2 | 12 |
| Redirections invité/anonyme, confidentialité, conditions d'utilisation, retour Google en erreur | 5 | 30 |
| Affaires : chargement volontairement suspendu, erreur HTTP 503, liste vide | 3 | 18 |
| **Total ajouts** | **42** | **252** |

**Matrice cumulée :** 153 scénarios de pages + 24 scénarios de composants = 177 × 6 (desktop/tablette/mobile, clair/sombre) = **1 062 configurations prévues**. Les nouvelles scènes ne sont pas déclarées réussies avant Playwright. 

Les états réseau sont simulés par interception locale. Le chargement est maintenu jusqu'à la prise de preuve ; dans la liste vide, l'absence de la fiche fictive est vérifiée sans présumer l'existence d'un message d'état vide. Les formulaires sont ouverts, jamais soumis. Les six étapes d'onboarding sont atteintes par saut non persistant ; les boutons de finalisation et d'autorisation ne sont pas actionnés. Les deux redirections testent l'interface, pas les ACL serveur. L'ouverture de modale inclut la preuve axe et le diagnostic de focus (8 Tab, Échap) ; le repli par texte sur une commande mobile est signalé, non considéré comme un nom accessible. 

Suite : consolider les résultats 09/10, distinguer défauts de fixture et défauts produit, couvrir cas denses/permissions plus fines et navigation clavier, établir les baselines visuelles validées et prioriser les corrections du design system.


## Campagne 11 — consolidation et compléments

09 : 802/810 réussis. 10 : 1 054/1 062 réussis, mêmes 8 échecs. Les 6 AO sont des assertions de plan incohérentes, la bibliothèque tablette constitue une anomalie visuelle corroborée. 3 scénarios nouveaux : plan Enterprise (6), parcours clavier onglet veille (6), données denses projets (6), total **1 080 configurations prévues**. Les corrections de recette ne sont pas déclarées validées avant exécution. Le rapport consolidé inclut une matrice filtrable, 16 familles dédupliquées, extraction des résultats axe et maquettes avant/après. La couverture fine des ACL serveur, lecteur d'écran, performance et baselines reste à établir.
