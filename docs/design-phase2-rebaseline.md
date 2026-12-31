# Phase 2 — Lot 2.0 : recalage du 30 décembre 2026

Référence figée : `cac2d319065592ade90dc6a32f87cf69b7694bc0` (main). Comparaison avec `880f2276f9c1154805b74cfb395fafd4b88f3fd5` (recette précédente) : 56 commits, 300 chemins retournés par GitHub. La liste de comparaison est potentiellement plafonnée et les statistiques tardives incomplètes ; ne pas la traiter comme exhaustive.

## Décisions de préservation
- DESIGN.md actuel prime sur l'ancien audit #870. Conserver Tabler, thème sombre par défaut, Inter, exceptions KB et Inspiration, couleurs fonctionnelles des actions, adaptation native Windows séparée.
- Préserver la navigation réorganisée, le fil d'Ariane et les onglets affaire. Ne pas réintroduire l'ancienne structure. Préserver la revue de projet à onglets validée le 29/12.
- Ne pas modifier les règles métier, permissions, exports, contrats, facturation, API, migrations ni le découpage des packages agents.
- Les agents peuvent être absents selon le build : tester les variantes disponibles, sans simuler une disponibilité réelle.
- #870 et #895 restent indépendantes, aucune fusion automatique.

## Périmètre à réauditer
| Domaine | Priorité | Vérification |
|---|---|---|
| Navigation / fiche affaire | P0 | Sidebar, raccourcis, breadcrumb, onglets, revue projet, clavier et mobile |
| Finance | P0 | TVA mensuelle, encaissements, prévisionnel, propositions, honoraires |
| ACT / marchés | P0 | Tableau de bord appels d'offres, pièces signées, sollicitations, dépôts |
| GED / documents | P0 | Déplacement, partage, pièces entreprises, QR plans |
| Courrier / messagerie | P1 | Courrier, notifications groupées, composition |
| Inspiration / base de données | P1 | Exceptions graphiques documentées, catalogue, partage |
| Agents / aide / Windows | P1 | Disponibilité conditionnelle, aide, adaptation native distincte |

## Routes actuelles (inventaire statique App.tsx, pas une preuve de rendu)
```tsx
<Route path="/login" element={<Login />} />
<Route path="/cloud-import-progress" element={<CloudImportProgress />} />
<Route path="/register" element={<Register />} />
<Route path="/forgot-password" element={<ForgotPassword />} />
<Route path="/reset-password" element={<ResetPassword />} />
<Route path="/onboarding" element={<Onboarding />} />
<Route path="/agency-setup" element={<AgencySetup />} />
<Route path="/privacy" element={<PrivacyPolicy />} />
<Route path="/terms" element={<TermsOfUse />} />
<Route path="/auth/google/callback" element={<GoogleAuthCallback />} />
<Route path="/depot/:token" element={<DepotOffres />} />
<Route path="/doe/:token" element={<DepotDoe />} />
<Route path="/pieces/:token" element={<DepotPieces />} />
<Route path="/chantier/:token" element={<ChantierPublic />} />
<Route path="/plan/:token" element={<PlanPublic />} />
<Route path="/" element={<Dashboard />} />
<Route path="/projects" element={<Projects />} />
<Route path="/projects/:id" element={<ProjectDetail />} />
<Route path="/references" element={<References />} />
<Route path="/inspirations" element={<InspirationCatalogue />} />
<Route path="/documents" element={<Documents />} />
<Route path="/share-target" element={<ShareTarget />} />
<Route path="/proposals" element={<Proposals />} />
<Route path="/invoices" element={<Invoices />} />
<Route path="/invoices/tva" element={<TvaMensuelle />} />
<Route path="/tenders" element={<Tenders />} />
<Route path="/tenders/:id" element={<TenderDetail />} />
<Route path="/specifications" element={<Specifications />} />
<Route path="/specifications/:specId" element={<Specifications />} />
<Route path="/base-de-donnees" element={<BaseDeDonnees />} />
<Route path="/base-de-donnees/:pageId" element={<BaseDeDonnees />} />
<Route path="/team" element={<Team />} />
<Route path="/gantt" element={<Gantt />} />
<Route path="/previsionnel-honoraires" element={<HonorairesPrevisionnel />} />
<Route path="/plan-de-charge" element={<PlanDeCharge />} />
<Route path="/calendar" element={<CalendarPage />} />
<Route path="/kanban" element={<Kanban />} />
<Route path="/partages" element={<SharedProjects />} />
<Route path="/contacts" element={<Contacts />} />
<Route path="/mailbox" element={<Mailbox />} />
<Route path="/templates" element={<ProjectTemplates />} />
<Route path="/settings" element={<Settings />} />
<Route path="/billing" element={<Billing />} />
<Route path="/notifications" element={<Notifications />} />
<Route path="/mcp/authorize" element={<McpAuthorize />} />
<Route path="/profile" element={<Profile />} />
<Route path="/profile/:userId" element={<Profile />} />
<Route path="/messages" element={<Messages />} />
<Route path="/reunions" element={<Reunions />} />
<Route path="/appels" element={<PhoneCalls />} />
<Route path="/courrier" element={<Courriers />} />
<Route path="/courrier/:id" element={<CourrierDetail />} />
<Route path="/documents-entreprises" element={<PiecesTiers />} />
<Route path="/ordres-de-service" element={<OrdresDeService />} />
<Route path="/contrats" element={<Contrats />} />
<Route path="/document_templates" element={<DocumentTemplates />} />
<Route path="/temps" element={<Navigate to="/team?tab=temps" replace />} />
<Route path="/conges" element={<Navigate to="/team?tab=conges" replace />} />
<Route path="/agents" element={<Agents />} />
<Route path="/agents/:id/chat" element={<AgentChatPage />} />
<Route path="/agents/:id/edit" element={<AgentConfig />} />
<Route path="/agents/alertes" element={<AgentAlerts />} />
<Route path="/agents/apprentissage" element={<AgentLearning />} />
<Route path="/agents/historique" element={<AgentHistory />} />
<Route path="/agents/missions" element={<AgentMissions />} />
<Route path="/admin" element={<RequireSuperAdmin><AdminDashboard /></RequireSuperAdmin>} />
<Route path="/admin/tenants/:id" element={<RequireSuperAdmin><AdminTenantDetail /></RequireSuperAdmin>} />
<Route path="/admin/support" element={<RequireSuperAdmin><AdminSupport /></RequireSuperAdmin>} />
<Route path="/support" element={<Support />} />
<Route path="/maf-declaration" element={<MafDeclaration />} />
<Route path="/superpdp" element={<SuperPDPPortal />} />
<Route path="/chorus-pro" element={<ChorusProPortal />} />
```

### Déclarations ajoutées ou modifiées depuis la recette
```tsx
<Route path="/pieces/:token" element={<DepotPieces />} />
<Route path="/inspirations" element={<InspirationCatalogue />} />
<Route path="/invoices/tva" element={<TvaMensuelle />} />
<Route path="/courrier" element={<Courriers />} />
<Route path="/courrier/:id" element={<CourrierDetail />} />
<Route path="/documents-entreprises" element={<PiecesTiers />} />
```
### Déclarations retirées ou remplacées
```tsx
(aucune)
```

## Recette et lots
2.0 : inventaire statique, puis captures réelles de référence sur fixtures actuelles (desktop 1440, tablette 768, mobile 360, deux thèmes). Réutiliser les tests GED, notifications, propositions, appels d'offres et bibliothèque. Ajouter fixtures manquantes séparément. Données fictives, aucune mutation réelle, réseau externe bloqué. Documenter les états non couverts, ne pas confondre test de composant et écran complet.
2.1 : réconcilier DESIGN.md, CSS et composants partagés, sans nouvelle identité imposée. Vérifier contrastes, focus, cibles tactiles, exceptions existantes.
2.2 : navigation et hiérarchie, seulement écarts confirmés après les refontes récentes.
2.3 : tableaux, formulaires, listes, états vides et erreurs.
2.4 : PRO/ACT/DET et finance, préserver les flux métier.
2.5 : responsive, tactile, zoom, thèmes, offline et Windows selon périmètre.
2.6 : recette globale et comparatifs avant/après depuis cette référence, CI/Playwright sur head exact, validation humaine et iPad.

## Limites
Ce document est un recalage statique initial. Aucun nouveau constat visuel ni conformité WCAG globale n'est affirmé. Captures, inventaire exhaustif des sous-vues et validation physique restent à réaliser. Toute PR de correction doit partir de main à jour et être validée avant fusion.


### Campagne 2.4 — référence actualisée au 30 décembre 2026

Base de code applicatif : `8c7bad0b5a0fc0a44627996750937cc0cd96d416`. Les évolutions récentes de DESIGN.md, FolderTabs, pastilles de remarques ouvertes, ventilation des honoraires et rentabilité sont conservées. La recette monte App et ses composants réels, dont ProjectDetail, avec une session SDK fictive locale et des réponses HTTP synthétiques en lecture seule. La matrice prévoit INFOS, HONOS, PRO, ACT, DET, CORRESPONDANCE et TVA sur trois fenêtres et deux thèmes (42 vues, plus deux vues du sélecteur mobile), avec mesures, erreurs et routes non simulées en pièces jointes. Le jeu d'essai représente une affaire en DET, un compteur de cinq remarques et des heures/coûts sur trois phases. Il ne valide ni les calculs contractuels complexes de groupement ni les flux de production. Les résultats visuels et la couverture effective restent à confirmer par les artefacts Playwright.


### Correction HONOS — 31 décembre 2026

La campagne 04 (rapport Playwright 52846765602, artefact 18280977352) avait constaté un débordement documentaire de 344 px à 360 px et de 8 px à 768 px, dans les deux thèmes, sur HONOS. Les autres cartes tenaient dans la fenêtre. Cause probable localisée : le libellé sr-only de la colonne d’actions du tableau des avenants (position absolue sans bloc contenant local). On rend les cadres de défilement financièrement denses positionnés et contraints en largeur ; aucun masquage de colonnes ni overflow global ajouté. Les cadres sont nommés, focusables au clavier. Sur mobile, marges du formulaire réduites, colonne mission collante resserrée, actions des notes existantes regroupées sous les données et cibles de 44 px. Les calculs, valeurs, droits, routes et actions restent inchangés.

Référence de code : `8bf7e074e3031bfef7495756ca0640bddf2a4407` (le style classeur s’applique désormais aux affaires ouvertes, non aux sections ; nouvelle route batch /api/open-items conservée). La recette teste la page HONOS, le formulaire nouvelle note, le formulaire nouvel avenant et une note fictive déjà existante, sur 3 tailles et 2 thèmes ; zéro débordement global exigé et défilement interne vérifié. Aucun enregistrement de note, avenant ou facture n'est déclenché. Les screenshots et mesures après correction, puis les contrôles CI/E2E, restent à examiner avant toute fusion ; cas financiers complexes et appareils physiques non validés.
