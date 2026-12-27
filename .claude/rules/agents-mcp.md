---
paths:
  - "packages/archioffice-agents/**"
  - "mcp-server.ts"
  - "server/agent*.ts"
  - "server/routes/agent*.ts"
  - "server/mcp*.ts"
  - "src/components/agents/**"
  - "src/pages/Agent*.tsx"
---

# Agents IA et serveur MCP

> Règles extraites du CLAUDE.md racine, sans modification de contenu. Chargées quand Claude lit un fichier correspondant aux chemins ci-dessus.

### Écriture du DPGF par les agents et le MCP (`manage_dpgf`)

`manage_dpgf` (`projectWorkTools.ts`, scope `projects`, donc aussi exposé au MCP) ajoute, modifie
ou supprime des LIGNES du DPGF d'une opération, au lieu d'un UPDATE SQL sur `dpgfs` ou de
l'envoi du document entier. L'outil n'est qu'un client de `POST /api/projects/:id/dpgf/lignes`
(`server/routes/dpgf.ts`), qui applique l'opération par `server/dpgfLignes.ts` (pur, testé,
`tests/dpgfLignes.test.ts`) : même jeton, même cabinet que l'écran.

- **Actions** : `add_lignes` (lot, chapitre par numéro ou titre, défaut « DESCRIPTION DES OUVRAGES »,
  jusqu'à 300 lignes par appel, numérotation `<chapitre>.<n>` à la suite, `replace_existing` pour
  écraser une ligne vide « Nouvel article »), `update_ligne` et `delete_ligne` (par `id` ou numéro ;
  la suppression passe par la confirmation en deux temps, un `dry_run` serveur en donne l'aperçu).
  Il ne crée ni DPGF, ni lot, ni chapitre : le lot doit exister (`manage_project_lots`).
- **Jamais touchés** : un chapitre `cctpOnly`, et une ligne qui porte un `cctpDescription`
  (conservée par `replace_existing`, refusée en suppression). Une nouvelle ligne n'a ni
  `batimentId`, ni `phaseId`, ni `trancheId` : `batimentId: ''` voudrait dire « aucun bâtiment, sans
  héritage », l'absence « hérite du chapitre ou du lot ».
- **Un appel est accepté en entier ou refusé en entier** (quantité et prix numériques et positifs,
  lot et chapitre existants) ; erreurs en français, avec la liste des lots ou chapitres disponibles.
  Rejouer `add_lignes` ajoute de nouveau : refaire un import passe par `replace_existing`.
- **Totaux** : `prixTotal` des lignes touchées, `sousTotal` de chaque lot, `totalHT` et `totalTTC`
  (champ `TVA` du document, 20 % à défaut) ; le récapitulatif rend les lignes ajoutées par lot et
  les sous-totaux.
- **Limite de la concurrence, à connaître** : `dpgfs` n'a ni `updated_at` ni version (aucune
  migration n'a été faite) et le texte `data` est trop gros pour une comparaison dans une requête
  PostgREST. La route sérialise donc les écritures par DPGF dans le processus et RELIT le document
  juste avant d'écrire (trois essais, puis 409). Cela couvre des appels d'agent simultanés et la
  plupart des enregistrements de l'application web, pas la fenêtre de quelques millisecondes entre
  la relecture et l'écriture, ni plusieurs instances du serveur. L'autosauvegarde de l'écran réécrit
  de toute façon le document entier : une colonne `updated_at` (ou une fonction SQL atomique) serait
  la vraie réponse, à décider séparément.

### Suivi VISA (agents et MCP : `manage_visas`)

`manage_visas` (`visaSuiviTool.ts`, scope `projects`, branché dans `businessTools.ts`, donc exposé au MCP par
`buildAgentTools(MCP_CAPS)`) est un simple client de `/api/projects/:id/visa-suivi/**`
(`server/routes/visaSuivi.ts`) : même jeton, même cabinet, mêmes validations que l'écran. Voir
`.claude/rules/chantier-visa.md` pour le modèle de données.

- **Actions** : `list` (fiches et documents à fournir, filtres lot, entreprise, état), `recap` (tous les
  documents, filtres lot, entreprise, état, période, `historique`), `create_fiche` (lot par id, numéro ou
  titre, entreprise par nom ou `contact_id`, lignes), `add_lignes`, `update_ligne`, `set_etat` (état de
  plusieurs lignes d'une fiche), `new_indice` (nouvelle ligne de la même suite, l'ancienne est conservée),
  `update_fiche`, `remove_ligne` et `remove_fiche`.
- **Le statut d'une fiche n'est jamais écrit** : le serveur le calcule d'après l'état des lignes
  (`statutFiche`). L'outil change l'état des lignes, pas la fiche.
- **Numéro d'envoi attribué par le serveur** (max + 1 par affaire, lot et entreprise, nouvel essai sur
  `23505`) : un agent ne l'invente ni ne le fixe.
- **Suppressions** : `remove_ligne` et `remove_fiche` passent par `needs_confirmation` puis `confirm: true`.
- Test : `tests/agentVisaTool.test.ts`.

### Veille concurrentielle : avis de résultats (agents et MCP : `manage_award_notices`)

`manage_award_notices` (`awardNoticeTool.ts`, scope `tenders`, branché dans `businessTools.ts` hors de la voie `project_id`, donc
exposé au MCP par `buildAgentTools(MCP_CAPS)`) est un simple client de `/api/award-notices/**` (`server/routes/awardNotices.ts`) :
même jeton, même cabinet, même réservation au plan Enterprise que l'écran (le 403 `ENTERPRISE_ONLY` est relayé tel quel). Voir
`.claude/rules/propositions-ao.md` pour le modèle de données.

- **Actions** : `stats` (filtres `du`, `au`, `department`), `list`, `get` (lauréats, groupement, appels d'offres rapprochés),
  `group_proposal` (`buyer`, `department`), `group_argument` (argumentaire rédigé par l'IA, voir ci-dessous), `preview` (lit un avis sans rien enregistrer : `text` ou `url`, lien BOAMP ou numéro d'annonce), `import` (idempotent ; `group_members`
  facultatif pour corriger les rôles d'un texte, ignoré pour un avis lu par `url`, qui devient public), `history` (reprise de l'historique
  du BOAMP, voir ci-dessous), `add_competitors` (`notice_id` + `tender_id`), `set_status` (`nouveau` ou `ignore`).
- **Jamais un taux de réussite** : seul le lauréat est nommé dans un avis. Les réponses de `stats` et `group_proposal` portent un
  `rappel`, la description de l'outil et le prompt (`systemPrompts.ts`) imposent de dire sur combien d'avis et de groupements lus
  reposent les chiffres.
- **`group_argument` consomme des crédits IA** (`POST /api/award-notices/group-proposal/argument`, `buyer`, `department`, `tender_id`
  facultatifs ; le serveur recalcule le classement) : premier appel sans `confirm` rend `needs_confirmation` (sans appeler le
  serveur), `confirm: true` seulement après l'accord explicite de l'utilisateur, jamais de la propre initiative de l'agent. La
  réponse porte `argumentaire`, `fondee_sur` et un rappel de relecture ; 400 sans groupement lu, 402 crédit épuisé, relayés tels quels.
- **`history` ajoute des avis PUBLICS** partagés entre cabinets (`POST /api/award-notices/history`) : une année au plus par appel,
  100 avis par appel (`du`, `au`, `department`, `offset`). `source: 'ted'` + `country` (ISO3 étranger, jamais FRA) lit TED au lieu du BOAMP ; `url` accepte aussi un lien TED. `dry_run: true` compte sans rien écrire et se passe de confirmation ;
  sinon premier appel sans `confirm` (`needs_confirmation`), `confirm: true` après l'accord explicite de l'utilisateur, jamais de
  l'initiative de l'agent. La réponse rend `suite` (reprendre avec `offset = suite` tant que `fini` est faux) et `ignores`.
- **PDF** : un PDF se lit par l'écran « Importer un avis » ; l'agent fournit le texte de l'avis ou, mieux, le lien BOAMP (`url`).
- Aucune suppression d'avis n'existe côté API : pas de `confirm`. Rejouer `import` ne crée rien de plus ; un avis public n'est jamais modifié.
- Test : `tests/agentAwardNoticeTool.test.ts`.

### Répartition des honoraires d'une proposition (agents et MCP : `manage_fee_distribution`)

`manage_fee_distribution` (`feeDistributionTool.ts`, scope `proposals`, exposé au MCP par `buildAgentTools(MCP_CAPS)`) lit et écrit la
grille « Répartition des honoraires » d'une proposition par MISSION et par TRANCHE (`proposals.fee_distribution`, voir
`.claude/rules/propositions-ao.md`). Client de `GET /api/proposals` et `PUT /api/proposals/:id` : mêmes validations de tranches que
l'écran (400 `Tranches invalides`). Avant, la répartition ne se réglait qu'à l'écran. Appels d'offres non couverts : leur `PUT`
réécrit toute la fiche (jalons, critères, groupement) et exigerait de renvoyer l'appel d'offres entier.

- **Actions** : `list` (tranches, missions avec montant, tranche et parts par intervenant, totaux ferme, conditionnel et global,
  écart avec les honoraires HT du devis), `set_tranches` (REMPLACE la liste ; au moins une ferme ; `contrat_tranches` ; liste vide =
  mode tranches désactivé), `set_missions` (id ou nom exact ; `creer: true` pour une nouvelle ; `montant` HT ; `repartition` en % par
  intervenant, somme de 100 par mission ; `tranche` déplace, `copie: true` répartit sur une autre tranche par une copie de la ligne,
  id `<mission>__<tranche>`) et `remove_missions`.
- **Jamais de perte silencieuse** : modifier un montant déjà renseigné, retirer une mission ou une tranche (ses missions passent dans la
  première tranche ferme) passent par `needs_confirmation` puis `confirm: true`. Un appel est accepté ou refusé en entier. Un JSON
  enregistré illisible est refusé, jamais traité comme vide.
- **Pièges évités** : le `PUT /api/proposals/:id` supprime puis réinsère les spécialités (cotraitants) quand `specialties_list` manque :
  l'outil renvoie toujours la liste lue. `amount` n'est jamais envoyé : le serveur le recalcule
  d'après toutes les missions, l'outil rend l'ancien (`honoraires_ht_avant`) et le nouveau total. Les cotraitants et
  leurs parts par défaut restent à l'écran : un intervenant absent de la proposition est refusé.
- Test : `tests/agentFeeDistribution.test.ts`.

### Suivi des stagiaires (agents et MCP : `manage_stagiaires`)

`manage_stagiaires` (`stagiairesTool.ts`, branché dans `businessTools.ts` hors de la voie `project_id`, périmètre `stagiaires`,
exposé au MCP par `buildAgentTools(MCP_CAPS)`) est un simple client de `/api/stagiaires` (`server/routes/stagiaires.ts`) : même
jeton, même cabinet, mêmes validations que l'onglet Stagiaires d'Équipe et RH, et même réservation aux rôles `admin`, `manager` et
`administratif` (`ROLES_STAGIAIRES`) : le 403 de la route est relayé, l'agent dit que c'est réservé. Avant (décembre 2026), rien
n'était exposé et Sophie répondait sur un stagiaire sans voir sa fiche (« désigner un tuteur » alors qu'il y en avait un).

- **Périmètre, pas ressource CRUD** : l'entrée `stagiaires` d'`AGENT_RESOURCES` n'a ni création, ni modification, ni liste
  (`knownFields: []`) ; elle sert à la case de `/agents/:id/edit` et au MCP. `create_record` et consorts ne s'y appliquent pas.
  Donnée au métier `secretaire` (`AGENT_DEFAULT_ACTION_SCOPES` et `supabase/migrate_agent_stagiaires_scope.sql` pour les
  agents existants) ; un autre agent la reçoit en la cochant dans `/agents/:id/edit`.
- **Actions** : `list` (filtres `recherche`, `statut`), `get` (`stagiaire` par nom, exact puis partiel unique, ou `stagiaire_id`),
  `create` (`contact` par nom exact ou `contact_id`, le contact doit exister ; dates obligatoires), `update` (seuls les champs
  donnés partent, la route complète avec la fiche) et `remove` (`needs_confirmation` puis `confirm: true`).
- **Tuteur par son nom, son e-mail ou son id**, lu dans `/api/team` (invités exclus) ; chaîne vide = retirer. La réponse nomme le tuteur.
- **Calculs lus, jamais écrits** : statut, minimum légal de gratification et alertes viennent du serveur (`calcul`).
- **Pièces jointes hors de portée** (conventions, attestations) : ni l'outil, ni l'index RAG, ni le contexte du chat ne les lisent.
- Test : `tests/agentStagiairesTool.test.ts`.

### Intervenants d'une affaire (agents et MCP)

Les intervenants (`project_stakeholders`, liste « Intervenants » de la fiche) ne sont pas une
ressource de `AGENT_RESOURCES` : ils vivent dans la fiche affaire (`stakeholders_list`) et
s'écrivent par `PUT /api/projects/:id/stakeholders`, qui REMPLACE toute la liste. Un agent
n'avait donc aucun moyen d'y toucher et créait une tâche « mettre à jour les intervenants » à la
place. `manage_project_stakeholders` (`projectStakeholdersTool.ts`, scope `projects`, exposé au
MCP) fait `list`, `add` et `remove` : il relit la liste (`/full`), y applique la demande et
renvoie l'ensemble. Une ligne existante garde son identifiant (les présences de compte rendu s'y
rattachent), un doublon (même contact, même rôle) est ignoré, un contact se désigne par
`contact_id` ou par son nom exact (plusieurs fiches homonymes : refus et liste des candidats),
un rôle est obligatoire. `remove` passe par la confirmation en deux temps de `delete_record`.

### Faisabilité d'une proposition (agents et MCP)

`manage_proposal_feasibility` (`proposalFeasibilityTool.ts`, scope `proposals`, exposé au MCP par `buildAgentTools(MCP_CAPS)`)
lit et écrit l'étude de faisabilité d'une proposition (`proposal_feasibility_sections`, indice et date de diffusion). Simple client
des routes `/api/proposals/:id/feasibility` (`server/routes/proposalFeasibility.ts`) : même jeton, mêmes plafonds, même cabinet que l'écran.

- **Actions** : `list` (indice, date, rubriques avec état et longueur), `read` (texte complet, par `section_id` ou titre exact),
  `add` (titre obligatoire, un titre déjà présent est refusé sans tenir compte de la casse), `update` (`new_title`, `content`,
  `instructions`), `remove`, `reorder` (les rubriques non citées suivent, dans leur ordre) et `set_meta` (indice de 4 caractères au plus,
  date `YYYY-MM-DD`, une valeur non fournie est conservée, une valeur vide efface).
- **Jamais de perte silencieuse** : remplacer un texte déjà rédigé et `remove` passent par `needs_confirmation` puis `confirm: true` ;
  compléter une rubrique vide n'en demande pas. Les extraits de cartes (`illustrations`) ne sont jamais touchés.
- **Pièces jointes** (`list_attachments`, `attach`, `file_attachment`, `unfile_attachment`, `detach`) : le fichier est attaché à la PROPOSITION
  (`documents.resource_type = 'proposals'`) puis RANGÉ dans une rubrique (`proposal_feasibility_sections.attachment_ids`, jsonb d'identifiants de
  `documents`, `supabase/migrate_proposal_feasibility_attachments.sql`). `attach` prend un `document_id` de la GED, en COPIE (catégorie
  « Étude de faisabilité », 25 Mo au plus, l'original reste en place) par `POST /api/documents` ; avec `section_id` ou `title` il la range aussitôt
  (rubrique inconnue : refus AVANT tout dépôt ; rangement impossible après le dépôt : la pièce reste jointe et l'erreur le dit, rejouer la range) ;
  rejouer avec le même nom et la même taille ne double rien. `file_attachment` range une pièce déjà jointe, `unfile_attachment` la sort de sa
  rubrique (elle reste jointe), `detach` la retire de la proposition (confirmation en deux temps). `list_attachments` rend la rubrique de chacune,
  `read` les pièces de la rubrique, `list` leur nombre. Les extraits de cartes (`illustrations`) restent à part.
- **Règles du rangement** (`PUT /api/proposals/:id/feasibility/:sectionId`, corps `attachment_ids`) : seuls des documents de CETTE proposition
  et de ce cabinet (400 `inconnus` sinon, jamais d'écriture) ; une pièce n'est rangée que dans une rubrique, donc la ranger la retire des autres ;
  50 par rubrique, sans doublon ; un corps sans `attachment_ids` ne touche pas au rangement. `GET` ignore l'identifiant d'un document supprimé
  de la proposition (rien n'est réécrit). Instance non migrée : `GET` rend `attachment_ids: []`, le rangement échoue. Sur l'écran (`FeasibilityStudy.tsx`), chaque rubrique liste ses pièces
  rangées, en sort une (croix) ou en range une parmi celles de la proposition (une pièce déjà rangée ailleurs est déplacée) ; les exports PDF et
  Word citent ces pièces sous la rubrique (« Pièces jointes », `sectionAttachmentNames`). Pas vérifié dans un navigateur.
- **Hors périmètre** : la rédaction assistée du serveur (plan Enterprise, crédits), les données publiques du terrain et les exports
  restent sur l'écran. Une information absente s'écrit « à vérifier », jamais inventée (consigne de l'outil et du prompt).
- Test : `tests/agentProposalFeasibility.test.ts`, `tests/agentOutgoingAttachments.test.ts` (pièces jointes).

### Pièces jointes des brouillons de mail (`create_draft`, `update_draft`)

`document_ids` (liste d'identifiants de documents de la GED, `list_documents`) joint des fichiers à un brouillon. L'agent ne voit jamais d'octets :
`outgoingAttachments.ts` relit chaque document par l'API (URL signée, jeton de la personne), l'encode en base64 et l'envoie dans `attachments`
de `POST /api/mail/drafts`, donc par `sanitizeEmailAttachments` (20 pièces, 25 Mo). Tout ou rien : un document introuvable, vide ou trop lourd
refuse le brouillon entier.

- `update_draft` avec `document_ids` REMPLACE la liste complète des pièces (liste vide = tout retirer) : il passe par `POST /api/mail/drafts`
  avec `replaces_id`, comme la fenêtre de rédaction.
- **Jamais de perte silencieuse** : `PUT /api/mail/drafts/:id` réécrit un message Gmail ou IMAP SANS pièces jointes (Outlook, PATCH, les garde).
  `GET /api/mail/drafts/:id` rend donc `attachments` (noms et tailles) et `update_draft` refuse, sur Gmail et IMAP, de corriger un brouillon qui
  en porte déjà sans `document_ids` : l'erreur nomme les pièces et demande de redonner la liste.
- Test : `tests/agentOutgoingAttachments.test.ts`.

### Fiche d'un nouveau contact entreprise (agents)

`contactEnrichmentSection` (`systemPrompts.ts`) : tout agent qui écrit sur `contacts` (Sophie comprise) et qui peut chercher sur le web cherche, quand une entreprise est ajoutée, ses coordonnées publiques (adresse, téléphone, e-mail, site, SIRET) et ses spécialités, puis PROPOSE de compléter la fiche, jamais d'écriture sans accord. Spécialités : `corps_etat` pour une entreprise (Gros œuvre, Couverture, Bardage...), `specialite` pour un bureau d'études, ajoutées aux existantes. Homonymes : l'agent demande lequel.

**Deux façons de chercher, selon les capacités réelles de l'agent** : la recherche web native (Gemini, Claude : `webSearchActive`) ou `fetch_url` seul, ce qui est le cas de **Mistral** (pas de recherche native sur Chat Completions). Avec `fetch_url` seul, l'agent interroge l'annuaire officiel `https://recherche-entreprises.api.gouv.fr/search?q=...&etat_administratif=A&per_page=5` (JSON sans clé, le même service que `/api/entreprises/search` ; il donne SIRET, adresse, code NAF, ni téléphone ni e-mail) puis le site de l'entreprise (champ `website`, ou adresse fournie par l'annuaire ou l'utilisateur, jamais inventée). **`fetch_url` n'y est autorisé que par exception** à la règle « URL fournie par l'utilisateur », sur ces deux sources seulement (la description de l'outil, `tools.ts`, le dit aussi). Un indice code NAF vers métier est donné (43.91B couverture, 43.91A charpente, 41.20 gros œuvre...), présenté comme « déduit du code NAF » ; un métier fin comme le bardage ne se déduit pas d'un code et vient du site.

La règle dépend des capacités, pas du texte du prompt : elle survit à `system_prompt_override`, et aucune migration n'est nécessaire. Absente si l'agent n'écrit pas sur les contacts, ou n'a ni recherche web ni `fetch_url`. `corps_etat`, `specialite`, `siret` et `website` rejoignent les champs connus de la ressource `contacts`. Test : `tests/agentContactEnrichment.test.ts` (cas recherche native, `fetch_url` seul, les deux, aucun). Non vérifié contre un vrai modèle Mistral.

### Couverture des agents : outils d'opération, documents, Markdown

Au-delà des ressources CRUD de `AGENT_RESOURCES`, des outils écrits à la main couvrent ce que la
fiche affaire porte en listes ou en routes imbriquées (`projectWorkTools.ts`, scope `projects` ou
`meetings`, exposés au MCP) : `manage_project_lots`, `manage_project_cotraitants`,
`manage_project_members`, `manage_project_journal` (phase en cours et notes de phase),
`manage_observations`, `manage_meeting_attendees`. Même règle partout : rejouer est sans risque,
retirer passe par `needs_confirmation` puis `confirm: true`. **Le changement de phase reste un
geste humain** (checklist de contrôles, `POST /api/projects/:id/phase`). Réglages, équipe et
facturation restent hors des agents.

`AGENT_RESOURCES` gagne `rfis`, `avenants_moe`, `gpa_reserves`, `time_entries` et quatre sous-éléments
d'appel d'offres (`tender_*`). Deux drapeaux : `listParam` (liste lue par parent, `parent_id` dans
`search_records`/`get_record`) et `mergeOnUpdate` : le PUT de ces routes remet à null ou à zéro les
colonnes absentes du corps (notes d'une réunion, valeur et surface d'un appel d'offres...), donc
`update_record` relit l'enregistrement et renvoie TOUTES ses colonnes avec les champs fournis par-dessus.
À ne pas activer sur une route qui reprend le corps tel quel (`...req.body`) ou valide un schéma strict.

`documentTools.ts` : `list_documents` et `read_document` pour le chat (capacité `docsRead`), et
`attach_to` dans un bloc `artifact` pour ranger le fichier généré sur une fiche (seulement un type de
fiche du périmètre d'écriture de l'agent, jeton de la personne). Le MCP garde ses propres versions.

`businessTools.ts` couvre les modules sans route de collection à plat, chacun protégé par un scope
existant (`BUSINESS_TOOL_SCOPES`, aucune migration) : `manage_situations` (scope
`marches_entreprises` : cumul présenté/admis, période déduite, certify/reopen/mark_paid ; il ne
calcule JAMAIS retenue, révision, TVA ni net à payer, et refuse une situation saisie ligne par ligne),
`manage_project_notices` (list/read/write/generate, remplacer un texte rédigé passe par
confirmation, les notices réglementaires restent des brouillons), `manage_consultation` (entreprises
consultées de l'ACT : écrit la consultation ENTIÈRE en ne changeant que `entreprises`, jamais d'envoi
de DCE ; `list_offres`, `set_offre` et `remove_offre` saisissent les prix REÇUS par lot et par entreprise dans
`consultation.offres[]`, jamais dans le DPGF qui reste l'estimation : `set_offre` n'écrit qu'un total HT
(`mode_saisie: 'total'`), saisir une offre AJOUTE d'office l'entreprise aux entreprises consultées (fiche contact
rapprochée comme pour `add`, `envoyer_dce: false` : elle a déjà le dossier) et le lot à ses lots, sans rien
ajouter quand la saisie est refusée ; `remove_offre` ne retire jamais l'entreprise. Un montant saisi pose aussi
`offre_recue_le` (statut « Offre reçue ») à la date du jour quand l'entreprise n'en a pas, ou à la date donnée
(`offre_recue_le` de la ligne) ; une date déjà enregistrée n'est jamais écrasée d'office, et une entreprise
marquée « ne répond pas » garde ce statut (avertissement dans la réponse). Un devis qui ne couvre qu'une partie
du lot (spécialiste en chape) se marque `partielle: true` avec `perimetre` : voir `.claude/rules/act-marches.md`.
`set_offre` accepte aussi `notes_criteres` (points par critère hors prix et valeur technique, 0 au barème du critère,
clé = identifiant ou nom ; le prix est calculé, la valeur technique reste `note_technique` sur 100) et les commentaires
`analyse_financiere`, `analyse_technique`, `conclusion`, `pistes_economie` ; `list_offres` rend les notes calculées
(prix, critères, total, rang) par `consultationNotation.ts`, copie de `src/lib/actNotation.ts` (le paquet n'importe rien
de `src/`, parité vérifiée par `tests/agentConsultationNotation.test.ts`). `set_analyse_lot` écrit
`consultation.analyses_lots` (négociations, proposition de la maîtrise d'œuvre, décision de la commission) et `set_objet`
écrit `consultation.marche.objet` ; `list` rend l'objet et la grille de critères. `list` accepte `include_contact_details` (fiche contact : raison sociale, SIRET, adresse, département et région déduits du code postal, e-mail, téléphone), `include_geographic_analysis` et `local_radius_km` (défaut 50) : entreprises locales, extérieures et non géolocalisées, distance à vol d'oiseau entre le chantier et la fiche contact (géocodage BAN par `/api/address-search`, aucune coordonnée enregistrée en base, `consultationGeo.ts`), chaque entreprise comptée une fois (SIRET, puis contact, puis nom), ventilation par lot ; une adresse absente ou non géocodable n'est JAMAIS classée (`non_geolocalisee` avec sa raison). Une erreur de lecture rend un code (`ACCESS_DENIED`, `PROJECT_NOT_FOUND`, `CONSULTATION_READ_FAILED`), jamais une liste vide.
`set_postes` (`consultationPostes.ts`, testé dans `tests/agentConsultationPostes.test.ts`) saisit le DÉTAIL d'un devis dans
le DPGF de référence : `offres: [{lot, entreprise, postes: [{numero | id, prix_unitaire | pour_memoire: true}],
postes_ajoutes?: [{numero?, designation, unite?, quantite?, prix_unitaire | pour_memoire}]}]`. Il écrit ce que l'écran écrit
(`dpgfs.offres`, `OffreDocument.prix`, offre « Saisie manuelle » créée au besoin, prix corrigé là où il est déjà ; mêmes
règles que `repartirSaisie`, recopiées car ce paquet n'importe rien de `src/`), puis le lot passe en `mode_saisie:
'postes'` avec un `montant_base` DÉDUIT des prix (jamais saisi). Ordre : la consultation d'abord (elle ajoute l'entreprise,
le lot et la date de réception par `set_offre`), puis les prix ; un échec du second temps le dit et rejouer est sans risque.
Un poste peut porter `quantite` : la quantité PROPOSÉE par l'entreprise, gardée dans son offre (`OffreDocument.quantites`)
seulement si elle diffère de celle du DPGF, à la virgule près (absence = même quantité, une quantité qui reprend celle du DPGF
efface l'ancienne) ; la réponse rend `quantites_differentes_du_dpgf`. Le total du lot suit la base de la consultation
(`base_quantites`) : quantités du DPGF sauf quantités ACCEPTÉES (`quantitesAcceptees`, qui se posent à l'écran, jamais par l'outil)
ou, base « entreprise », celles de l'entreprise ; voir `.claude/rules/act-marches.md`. Garde-fous : un numéro inconnu ou ambigu refuse le LOT entier (rien n'est écrit, la liste des numéros possibles est
rendue) ; `pour_memoire` n'est jamais 0 ; remplacer un total saisi à la main demande confirmation (ancien et nouveau
total) ; une ligne de devis qui regroupe plusieurs postes se saisit en `postes_ajoutes`, JAMAIS répartie entre postes, et
rejouer la même ligne (même numéro et désignation) la met à jour sans la doubler ; le DPGF n'est jamais modifié.
Limites : DPGF seulement (une consultation sur le bordereau est refusée) ; un total d'article « option » n'entre pas dans
le total du lot, comme à l'écran. Un lot saisi poste par poste n'est
écrasé qu'avec confirmation, `remove_offre` passe par la confirmation en deux temps ; les prix par article et
les lignes de négociation restent à l'écran ; ne pose pas `offre_recue_le`, qui se règle par `update`. Limite :
sans mode enregistré, une offre dont les prix sont arrivés par le portail de dépôt ou un ancien import PRO est
lue comme « poste par poste » par l'écran, que l'outil ne détecte pas : il la remplace alors sans demander),
`create_invoice_from_note` (scope `invoices`, montants confirmés avant génération) et
`manage_calendar` (scope `meetings` : agenda agrégé réunions + jalons + tâches + Google, création,
déplacement et suppression d'événements Google). Les événements Google passent par
`POST/PATCH/DELETE /api/google-calendar/events` (`server/googleCalendarEvent.ts`, pur et testé :
fuseau Europe/Paris, jour entier à fin exclusive) ; ce sont des événements propres, que
« Synchroniser » (jalons et tâches) ne reprend ni ne supprime. La ressource `invoices` accepte
maintenant les lignes (`items`) et se supprime tant qu'elle est en brouillon (le serveur refuse le
reste) ; le numéro n'est jamais écrit par un agent.

**Réponses d'agent en Markdown** : `client/chatMarkdownParser.ts` (analyse pure, testée) puis
`ChatMarkdown.tsx` rendent titres, listes, tableaux, gras et liens sans HTML brut. Seuls http(s),
mailto, tel et les chemins relatifs sont des liens ; un lien vers l'application navigue sans recharger.

### Pages de la base de données du cabinet (agents et MCP)

`kb_pages` (`AGENT_RESOURCES`, `types.ts`) donne aux agents et au MCP les pages et notes de la « Base de
données » du cabinet (écran `/base-de-donnees` ; voir `server/routes/knowledgeBase.ts`, `src/lib/kb.ts`,
`supabase/migrate_kb_pages.sql`). Ressource ordinaire : `create_record`, `search_records`, `get_record`,
`update_record` et `delete_record` (hors MCP) en héritent, sans outil écrit à la main.

- **Texte brut seulement.** Un agent écrit `texte` (un paragraphe par ligne) : le serveur le convertit en
  document Tiptap (`kbTextToContent`) et recalcule le texte indexé. `content` et `properties` ne sont pas
  des champs connus (`champs_ignores`) : un modèle ne fabrique pas de JSON Tiptap fiable, et les clés de
  `properties` sont des identifiants de colonnes qu'il ne connaît pas.
- **Tags** (`kb_pages.tags`, tableau de textes, `supabase/migrate_kb_pages_tags.sql`) : vrai champ, écrit par l'écran, les
  agents et le MCP (tableau ou saisie à virgules, nettoyé par `src/lib/inspirationTags.ts`). `PUT` remplace la liste, même
  sur une page enrichie. Recherche par tag dans `/api/kb/search` et `search_records`. Sans la migration : pages lues
  sans `tags`, écriture en 503 `KB_TAGS_NOT_MIGRATED`, champ masqué à l'écran.
- **Jamais de perte silencieuse.** `PUT` avec `texte` refuse (409 `KB_RICH_CONTENT`) une page qui porte des
  titres, listes, tableaux, fichiers ou images : la réécrire en texte brut les ferait disparaître. L'agent
  crée alors une nouvelle page. Une page vide ou faite de simples paragraphes se réécrit (`kbIsPlainContent`).
- **Lecture par la liste.** `search_records` et `get_record` lisent `GET /api/kb/pages` (`basePath`), puis
  filtrent en mémoire sur `title` : la route rend les pages hors corbeille, sans le JSON, avec `texte`
  coupé à 4 000 caractères (`texte_tronque: true`) et 500 pages au plus. La page entière reste à
  `GET /api/kb/pages/:id`. Pas de `mergeOnUpdate` : le `PUT` est partiel.
- **Suppression** = corbeille (`DELETE /api/kb/pages/:id`, restaurable depuis l'écran). La suppression
  définitive (`/permanent`) est réservée à admin, manager et pm, jamais à un agent.
- **Activée pour tous les agents** (choix du cabinet) : `AGENT_DEFAULT_ACTION_SCOPES` l'ajoute à chaque
  métier et `supabase/migrate_agent_kb_pages_scope.sql` l'a ajoutée à tous les agents existants (y compris
  ceux dont le périmètre était réglé à la main : elle ajoute une entrée, n'en retire aucune). Les quatre
  métiers d'ingénierie n'ont que ce périmètre. Un cabinet la décoche agent par agent depuis `/agents/:id/edit`.
- **Lien** : `record_url` ouvre `/base-de-donnees/:id` (`recordLinks.ts`). Les pièces jointes passent par
  `resource_type = kb_pages` (`DOCUMENT_RESOURCE_TYPES`, copie à maintenir avec `ATTACHABLE_RESOURCE_TYPES`).
- **À ne pas confondre** avec `search_knowledge` (RAG sur les fichiers de `documents`) et `firm_knowledge` :
  le texte saisi dans une page n'est pas indexé par le RAG (reporté), il se retrouve par `search_records`
  et par la recherche globale Ctrl+K.
- Tests : `tests/agentProjectWork.test.ts` (ressource, `texte`, titre obligatoire), `tests/knowledgeBase.test.ts`
  (liste, `texte`, refus sur page enrichie), `tests/recordLinks.test.ts`, `tests/agentAutonomy.test.ts`
  (périmètres par défaut), `src/lib/__tests__/kbFilters.test.ts` (conversion).

### Import de notes dans un CR de chantier (agents et MCP)

`import_site_report_notes` (`packages/archioffice-agents/src/server/siteReportNotesTool.ts`) range
des notes déjà structurées dans le BROUILLON d'un CR de chantier : `rubriques` (site_report_notes),
`observations` (rattachées au CR, lot résolu comme `add_site_report_observation`), `decisions` et
`meeting_notes` (ajoutées à la suite du texte existant). L'outil n'interprète rien : l'agent lit
d'abord la source (`read_email`, `read_email_attachment`, `read_document`) et fait le tri. Il suit les
mêmes garde-fous que les autres outils DET : scope `projects`, jeton de la personne (API REST en boucle
locale), jamais sur un CR diffusé, un seul brouillon choisi d'office sinon demande, doublons ignorés
(comparaison sans casse : rejouer un import ne change rien), un lot introuvable ou une ligne refusée
n'arrête pas le reste (`non_importes`, `lots_possibles`). Décisions et notes passent par UN `PUT
/api/reports/:id`, qui réécrit format, intervenants et prochaine réunion depuis le corps : l'outil les
renvoie tels que lus. Exposé au MCP sans code propre : `buildAgentTools(MCP_CAPS)` le reprend.

### Dictée vocale

Un micro dans la barre de saisie du chat (`client/useDictation.ts`). Le texte
reconnu se dépose dans la zone de texte et s'y **arrête** : la dictée n'envoie
jamais d'elle-même. Une reconnaissance vocale se trompe, et un agent qui écrit
dans la base ne doit pas agir sur une phrase que personne n'a relue.

Deux moteurs derrière la même interface, parce qu'aucun ne couvre tous les
postes :

| | « navigateur » | « serveur » |
|---|---|---|
| Mécanique | `SpeechRecognition` (Web Speech API) | `MediaRecorder` puis `POST /api/agents/transcribe` |
| Où | Chrome, Edge, Safari | partout où l'on peut enregistrer : Firefox, client Electron |
| Restitution | au fil de la parole | à l'arrêt de l'enregistrement |
| Coût | nul | jetons IA du cabinet, au tarif audio |

Le moteur navigateur passe en premier quand il existe. Le moteur serveur prend
le relais là où il n'existe pas — **et là où il existe mais ne fonctionne
pas** : dans le Chromium d'Electron, `webkitSpeechRecognition` est présent
mais échoue en `network`, le service de reconnaissance de Google étant lié à
un navigateur et pas à une application (même raison que pour le Web Push, plus
bas). D'où la bascule sur erreur, et pas seulement sur absence.

Trois points côté serveur :

1. **La transcription retranscrit, elle ne répond pas.** Une dictée est presque
   toujours une instruction adressée à un agent (« demande à Sophie de
   préparer le devis ») : un modèle laissé libre y répond au lieu de l'écrire.
   La consigne de `gemini.ts` le lui interdit explicitement, à `temperature: 0`.
2. **Le fournisseur de transcription ne suit pas forcément celui du chat.**
   `resolveTranscriptionProvider()` garde le fournisseur actif s'il sait lire
   de l'audio, et bascule sur Gemini sinon : Claude n'accepte aucune entrée
   audio, et la transcription Mistral (Voxtral) se facture à la minute, hors
   du catalogue au jeton sur lequel toute la facturation repose. Sans ce repli,
   un cabinet basculé sur Claude depuis `/admin` aurait un micro inerte alors
   que la clé Gemini de l'instance est là.
3. **Les jetons audio se facturent à leur propre tarif**
   (`ModelCost.audioInputUsdPerM`, 1,00 $/M contre 0,50 $/M en texte chez
   Gemini). Ils comptent dans les colonnes d'entrée de `agent_token_usage` ;
   c'est `endpoint_type = 'transcription'` qui les distingue. Un modèle sans
   tarif audio publié facture l'audio au tarif texte : une modalité non tarifée
   ne doit jamais ressortir moins chère que celle qu'on tarife.

Le vocabulaire du cabinet (sigles du métier, noms de projets) est soufflé au
moteur à chaque appel. Sans lui, « le CCTP du projet Villa Martin » ressort
phonétiquement, or c'est exactement ce que la dictée sert à nommer.

### Synthèse vocale

Symétrique de la dictée : un haut-parleur sur chaque message d'agent
(`client/useSpeech.ts`), qui lit à voix haute le texte déjà affiché. Rien à
faire relire ici — contrairement à la dictée, le texte a déjà été validé par
un humain avant d'arriver dans le chat (tapé par l'utilisateur, ou une réponse
d'agent déjà affichée à l'écran) : la synthèse ne fait que le prononcer.

Mêmes deux moteurs que la dictée, pour la même raison — aucun ne couvre tous
les postes :

| | « navigateur » | « serveur » |
|---|---|---|
| Mécanique | `speechSynthesis` (Web Speech API) | `POST /api/agents/speak`, lu via `<audio>` |
| Où | partout où des voix système sont installées | là où il n'y en a pas |
| Coût | nul | jetons IA du cabinet |

Le navigateur passe en premier. Le serveur prend le relais quand le premier
échoue, **pas seulement quand il est absent** : `speechSynthesis` existe dans
le Chromium d'Electron mais peut n'y exposer aucune voix, et `speak()` avale
alors la consigne sans jamais déclencher ni `start` ni `error` — un silence
au-delà d'un court délai (`BROWSER_START_TIMEOUT_MS`) vaut donc une panne,
exactement comme la dictée y échoue en `network` pour la même raison (le
moteur est lié au navigateur, pas à l'application).

Deux points côté serveur :

1. **La voix passe toujours par un modèle TTS dédié**
   (`DEFAULT_GEMINI_TTS_MODEL`, `gemini-2.5-flash-preview-tts`), jamais par le
   modèle de chat actif : aucun modèle de chat, chez aucun des trois
   fournisseurs, ne produit de l'audio en sortie. `resolveSpeechProvider()`
   n'a donc pas la branche « garder le fournisseur actif » de
   `resolveTranscriptionProvider()` — il n'y a rien à garder, seul Gemini sait
   faire, quel que soit le fournisseur choisi pour le chat dans `/admin`.
2. **Gemini TTS rend du PCM brut**, qu'aucun lecteur ne sait ouvrir sans
   conteneur. `pcmToWav()` (`gemini.ts`) l'enveloppe dans un en-tête WAV
   minimal (44 octets) plutôt que de dépendre d'une bibliothèque pour un
   format aussi simple à écrire soi-même.

La route répond en binaire (`audio/wav`), pas en JSON : un fichier encodé en
base64 gonflerait le transfert d'un tiers pour rien. Le coût et le solde
restant voyagent en en-têtes (`X-Cost-Eur-Cents`, `X-Remaining-Balance-Cents`)
plutôt que dans un corps qui n'est déjà plus du JSON.

### Lecture, modification, réécriture : jamais sur une lecture échouée

Un outil qui lit un bloc entier puis le réécrit (`manage_consultation` : consultation ACT) applique les mêmes règles que les
écrans (voir « Enregistrement automatique » dans `act-marches.md`) : (1) une lecture en échec arrête l'outil, avec un motif
distinct (accès refusé 401/403, introuvable 404, erreur serveur) et SANS écriture ; une ligne absente (`null`) est la seule
consultation « vide » légitime ; (2) une consultation présente mais illisible (chaîne JSON invalide) est refusée, jamais
traitée comme `{}` ; (3) l'écriture envoie `base_updated_at` lu avec elle (409 `DOC_STALE` si la ligne a changé) ; (4) le
serveur refuse de vider un bloc non vide (409 `EMPTY_REPLACE_REFUSED`) et l'outil ne passe jamais `confirmEmpty`. Un nouvel
outil de ce genre reprend ce schéma et son test (`tests/agentBusinessTools.test.ts`, « jamais sur une lecture échouée »).

### Écritures d'agent : schéma, défauts, erreurs

`AGENT_RESOURCES` (`packages/archioffice-agents/src/types.ts`) porte, pour
chaque ressource, quatre choses en plus de son libellé : `knownFields` (les
colonnes réellement acceptées), `required`, `enums` (vocabulaire fermé) et
`defaults`. `prepareRecord()` (`server/tools.ts`) s'en sert avant chaque
écriture pour écarter les champs inconnus, normaliser la casse des valeurs à
choix fermé et poser les défauts manquants — chaque intervention étant
rapportée au modèle (`champs_ignores`, `valeurs_par_defaut`) pour qu'il la
répercute à l'utilisateur.

Sans cette couche, un modèle qui invente un schéma plausible
(`validity_period`, `payment_terms`, `phases`) ou qui écrit `draft` au lieu de
`Draft` recevait un « Validation error » sans nom de champ, parce que le
tableau `details` de `validateBody()` était jeté avant d'atteindre le modèle.
Il n'avait alors aucun moyen de se corriger et enchaînait les variantes au
hasard. Le détail de l'erreur, les champs acceptés et le vocabulaire attendu
lui reviennent désormais en entier.

La posture correspondante est écrite dans le prompt (`systemPrompts.ts`) :
l'agent exécute une demande explicite sans la faire valider, ne réclame jamais
un champ facultatif, et rend compte de ses hypothèses **après** coup.

### Capacités et autonomie des agents

Au-delà du chat et des écritures CRUD (`action_scopes`), un agent porte quatre
capacités indépendantes, une colonne chacune sur `agents`, réglées par
l'architecte depuis `/agents/:id/edit` :

| Colonne | Outils exposés | Fichier |
|---|---|---|
| `web_fetch_enabled` | `fetch_url` | `server/webFetch.ts` |
| `mail_enabled` / `mail_send_enabled` | `search_emails`, `list_emails`, `read_email`, `send_email` | `server/mailTools.ts` |
| `geo_enabled` | `search_address`, `get_parcelle_cadastrale`, `get_zone_plu`, `get_risques`, `get_monuments_historiques` | `server/geoTools.ts` |
| `docs_read_enabled` | `read_cctp`, `read_dpgf` | `server/projectDocTools.ts` |

Comme les outils CRUD, tout passe par l'API REST de l'application en boucle
locale avec le jeton de l'utilisateur : un agent n'a jamais plus de droits que
la personne qui lui parle. `capabilitiesFromAgent()` (`src/types.ts`) est le
seul endroit qui traduit les colonnes en capacités, et il impose l'invariant
« pas d'envoi de mail sans lecture ».

Deux mécanismes tournent sans qu'on leur pose de question :

- **Alertes métier** — `server/agentAlerts.ts`. Un cycle (hebdomadaire par défaut,
  `AGENT_ALERTS_INTERVAL_HOURS` pour le changer) relit
  l'état de chaque cabinet et crée une alerte par situation anormale (études
  engagées sans contrat MOE signé, chantier sans OS, facture échue, réserves
  non levées, devis sans réponse, échéance d'AO, contrat signé non facturé,
  réunion sans compte rendu, tâches en retard). Chaque règle est activable et
  a un seuil réglable (`agent_alert_rules`). Une alerte est dédupliquée par
  `dedup_key` et refermée automatiquement quand sa cause disparaît.
- **Exécutions planifiées** — `packages/archioffice-agents/src/server/scheduler.ts`.
  Un agent exécute une consigne à cadence fixe et rend un compte rendu.
  Volontairement **en lecture seule** : hors session il n'existe aucun jeton
  utilisateur à transmettre à l'API interne, et fabriquer un jeton de service
  contournerait les contrôles que les actions d'agent traversent justement.

### Bibliothèque de connaissances des agents

`knowledge_enabled` (`supabase/migrate_agent_knowledge.sql`), une colonne de
plus sur `agents` réglable depuis `/agents/:id/edit`, off par défaut et
jamais héritée d'un template — même traitement que `web_search_enabled`.
Ferme le trou signalé par l'architecte : un agent ne pouvait s'appuyer que
sur `firm_knowledge` (l'historique interne du cabinet) ou sur des documents
joints AU MESSAGE COURANT, jamais sur un document déposé une fois pour
toutes pour lui — une réglementation, un DTU, une notice technique.

**Aucune nouvelle table.** `'agents'` rejoint `ATTACHABLE_RESOURCE_TYPES`
(`server/routes/documents.ts`) : un document de bibliothèque est une ligne
`documents` ordinaire, avec `resource_type = 'agents'` et `resource_id`
l'agent visé. Le dépôt, la liste et la suppression passent par
`<ResourceAttachments resourceType="agents" resourceId={agent.id} />`
(`src/components/ResourceAttachments.tsx`), affiché sur `/agents/:id/edit`
dès que `knowledge_enabled` est coché — le même composant générique que la
fiche permis, sans code dédié.

**Auto-injecté à chaque tour, jamais via un tool.** `buildAgentContext()`
(`packages/archioffice-agents/src/server/context.ts`) lit, quand
`capabilitiesFromAgent(agent).knowledge` est vrai, les documents
`resource_type = 'agents'` de CET agent (`resource_id = currentAgentId`),
en extrait le texte (`extractKnowledgeDocText()` — pdf-parse, mammoth, OCR
en repli sur un PDF scanné ; jamais de vision, une réglementation étant du
texte et non une photo) et les pose dans `ctx.knowledgeDocuments`. Même
principe que `firm_knowledge` : pas de recherche, pas de `tool` que le
modèle appellerait — le contenu est simplement dans le prompt
(`BIBLIOTHÈQUE DE CONNAISSANCES DE CET AGENT`, `systemPrompts.ts`), sous
`docContentsSection`/`firmKnowledgeSection` et donc lu même quand
`system_prompt_override` remplace tout le prompt généré (même raison que
ces deux sections).

**Plafonné pour rester un coût de jetons prévisible, pas un RAG.**
`MAX_KNOWLEDGE_DOCS` (10 documents) et `MAX_KNOWLEDGE_DOC_CHARS` (6000
caractères, tronqué au-delà) bornent ce qui part dans CHAQUE tour de CHAQUE
conversation avec cet agent — volontairement pensé pour des pièces courtes
à moyennes (notices, extraits de DTU), pas pour un corpus réglementaire de
plusieurs centaines de pages : ce dépôt n'a pas de recherche par mots-clés
ni d'embeddings, tout document déposé est relu en entier. `/agents/:id/edit`
le dit explicitement dans le texte d'aide du réglage.

### Apprentissage des agents : proposer, jamais appliquer

Un agent qui se voyait corrigé, ou qui butait sur une capacité qu'il n'avait
pas, n'avait aucun moyen de le retenir au-delà de la conversation en cours —
au tour suivant, il repartait de zéro. `learning_enabled`
(`supabase/migrate_agent_learning.sql`), une colonne de plus sur `agents`
réglable depuis `/agents/:id/edit`, off par défaut et jamais héritée d'un
template (même traitement que `knowledge_enabled`), donne accès à l'outil
`suggerer_amelioration(kind, titre, contenu, capacite_suggeree?)`
(`packages/archioffice-agents/src/server/learningTools.ts`).

**Trois natures de proposition**, jamais appliquées seules — même principe
que `needs_confirmation` sur `create_record` : mémoriser une correction,
signaler une capacité manquante ou rédiger une note change durablement le
comportement d'un agent, ça se confirme, ça ne se déduit jamais.

- `correction` — l'utilisateur vient de corriger une réponse ou une
  hypothèse de l'agent.
- `missing_capability` — l'agent n'a pas pu répondre correctement faute d'un
  outil ou d'un accès qu'il n'a pas ; `capacite_suggeree` nomme la colonne
  concernée (`mail_enabled`, `geo_enabled`...) pour que l'écran de revue
  pointe directement vers `/agents/:id/edit`.
- `knowledge_note` — l'agent propose lui-même une note pour sa mémoire (une
  règle ou une préférence du cabinet apprise en tâche).

**Retours de l'utilisateur depuis le chat** (`supabase/migrate_agent_learning_feedback_kinds.sql`).
Sous chaque réponse d'un agent qui a `learning_enabled`, trois boutons ouvrent
`FeedbackModal` (`AgentChat.tsx`) : `correction` (corriger une erreur), `note`
(un fait à retenir) et `improvement` (une amélioration à apporter). Ils déposent
une proposition `pending` par le MÊME `POST /api/agent-learning-suggestions` que
l'outil (`as_agent_id` revalidé, `learning_enabled` exigé) : une seule file, un
seul écran de revue, aucune seconde route. Les boutons n'apparaissent pas pour un
agent qui n'apprend pas ; l'envoi est confirmé par un message qui rappelle que la
proposition attend la validation d'un administrateur. Une instance qui avait joué
l'ancienne migration porte l'ancienne contrainte sur `kind` : la migration
complémentaire la remplace.

**Seul un administrateur valide.** `PUT /api/agent-learning-suggestions/:id` passe par
`requireRole('admin')`, injecté en dernier paramètre de `registerAgentRoutes` (comme
pour les missions et le RAG) ; sans garde injectée la route répond 403 plutôt que de
s'ouvrir. N'importe quel membre peut en revanche DÉPOSER une proposition : elle reste
`pending` et n'atteint le prompt qu'une fois approuvée. L'écran `/agents/apprentissage`
masque les boutons de validation aux autres rôles
(`tests/agentLearningGuard.test.ts`).

**Une file d'attente, pas une écriture définitive.** L'outil dépose la
proposition dans `agent_learning_suggestions`, statut `pending` — jamais dans
`documents` ni dans le prompt. L'architecte la revoit depuis
`/agents/apprentissage` (`AgentLearning.tsx`) et l'approuve ou la rejette
(`PUT /api/agent-learning-suggestions/:id`) ; `POST` (appelé par l'outil,
`as_agent_id`) revalide l'agent comme `POST /api/feed/posts` revalide
`as_agent_id` — introuvable, inactif ou sans `learning_enabled` est refusé.
Une proposition déjà traitée ne peut pas être retraitée (409).

**Seule une proposition *approuvée* devient mémoire, et jamais pour
`missing_capability`.** `buildAgentContext()` (`context.ts`) relit,
quand `learningEnabled` est vrai, les lignes `agent_learning_suggestions` de
CET agent au statut `approved` de ces natures (`correction`, `note`, `improvement`,
`knowledge_note`), dans
`ctx.learningNotes` — auto-injecté à chaque tour comme
`knowledgeDocuments`, jamais via un `tool`, jamais tant que le statut reste
`pending` (`MÉMOIRE D'APPRENTISSAGE`, `systemPrompts.ts`, plafonné à
`MAX_LEARNING_NOTES`/`MAX_LEARNING_NOTE_CHARS` — du texte court déjà en base,
pas un document à extraire). Une proposition `missing_capability` approuvée
ne déclenche RIEN d'automatique côté agent : approuver documente seulement
que l'architecte a vu la demande, activer la capacité reste un geste
volontaire distinct depuis `/agents/:id/edit` — jamais l'écran de revue lui-
même.

### Pièce jointe illisible : jamais passée sous silence

Incident du 12 octobre 2026 : un `.xls` de suivi de réserves (Stenay) joint au chat de Sophie n'avait
aucun extracteur, `buildAgentContext` l'écartait sans rien dire, et le modèle, qui savait qu'un fichier
était joint, en a inventé le contenu (cinq « réserves AOR » d'un autre projet) puis a créé des tâches
dessus. Trois garde-fous, à ne pas défaire :

- **Les tableurs sont lus** (`spreadsheetText.ts` : `.xls`, `.xlsx`, `.xlsm`, `.ods`, un bloc par onglet,
  noms d'onglets en tête, troncature annoncée), dans le chat (`context.ts`) comme dans
  `extractDocumentText` (outils MCP, pièces jointes de mail).
- **Un document joint non lu est TOUJOURS signalé** : `markUnread()` (`context.ts`) pose « CONTENU NON LU »
  dans `documentContents` pour un fichier introuvable, un format non pris en charge, un fichier vide,
  une erreur de lecture ou un délai dépassé. Plus aucun `return` muet dans cette boucle.
- **Règle de prompt** (`systemPrompts.ts`, `docContentsSection`, valable même avec
  `system_prompt_override`) : seul le contenu présent entre les repères existe, un onglet ou une ligne
  absents se disent, et on cite les lignes exactes reprises avant toute création d'enregistrement.

### Pas de création sans source (tous les agents)

Le prompt seul n'arrête pas un modèle qui hallucine : le contrôle est fait par le SERVEUR
(`packages/archioffice-agents/src/server/provenance.ts`, `tests/provenance.test.ts`). `create_record`,
`create_site_report`, `add_site_report_observation` et `import_site_report_notes` exigent
`source: { type, citation }` ; `executeAgentAction` refuse la création (`SOURCE_NON_VERIFIEE`, avant tout
appel réseau) si la citation (12 caractères utiles au moins) ne figure pas, hors casse, accents et
ponctuation, dans le `SourceCorpus` du tour : messages de la PERSONNE (historique compris), contenu des
documents joints lus, résultats des outils de LECTURE. Exclus : les messages de l'agent lui-même, les
résultats d'outils d'écriture et `consulter_agent`, pour qu'une invention ne puisse pas se citer.

Limites assumées : une image jointe ne se vérifie pas par texte (`image_jointe` accepté tant qu'une image
est jointe) ; une citation exacte prouve que la source existe, pas que l'enregistrement la reprend
fidèlement ; la liaison MCP (conversation hors de ce serveur) n'est pas contrôlée ; `update_record` n'est
pas couvert. La règle est aussi posée dans le prompt (`SOURCE_RULE`), même sous `system_prompt_override`.

### Délégation entre agents

Incident du 7 septembre 2026 : un agent avait créé 19 CCTP vides en réponse à
des demandes qui visaient en réalité la Bibliothèque d'ouvrages, faute d'outil
sur `articles_type` et de tout moyen de savoir qu'un collègue, lui, l'avait.
`AgentContext.colleagues` (`context.ts`) ferme cette boucle : à chaque appel,
`buildAgentContext()` liste les autres agents **actifs** du cabinet (jamais
l'agent lui-même — d'où le nouveau paramètre `currentAgentId`), avec leur nom,
leur métier et le libellé humain de leurs ressources autorisées (déduit de
`AGENT_RESOURCES` à partir de leur `action_scopes`).

Toujours peuplée, **sans condition de `context_scopes`** : à la différence des
projets, contacts ou du référentiel du cabinet, savoir qui d'autre existe dans
le cabinet n'expose aucune donnée métier — la restreindre derrière un scope
n'aurait fait que réintroduire le trou qui a causé l'incident pour certains
agents.

`buildAgentSystemPrompt()` (`systemPrompts.ts`) traduit cette liste en une
règle explicite (« Une demande qui sort de ton métier... ») : nommer le
collègue dont le rôle ou les ressources correspondent plutôt que d'improviser
avec la ressource la plus proche, et demander franchement à l'utilisateur qui
s'en occupe si aucun collègue listé ne convient — jamais deviner. La règle
survit à un `system_prompt_override` complet (comme les notes fetch_url et
messagerie) : elle vient des données (`ctx.colleagues`), pas du texte du
prompt, donc un architecte qui réécrit tout le prompt d'un agent ne doit pas
perdre au passage sa capacité à rediriger vers un collègue.

Sans `delegate_enabled` (capacité suivante), la délégation reste une
**suggestion faite à l'utilisateur** : nommer la bonne personne et le laisser
basculer de conversation lui-même.

### Consultation entre agents et flux d'activité

Deux capacités indépendantes, dans le même esprit que `web_fetch_enabled` —
une colonne de plus sur `agents`, réglable depuis `/agents/:id/edit`, off par
défaut (`supabase/migrate_agent_interop.sql`) :

| Colonne | Outil | Fichier |
|---|---|---|
| `delegate_enabled` | `consulter_agent` | `server/delegateTools.ts` |
| `notify_users_enabled` | `publier_flux_activite` | `server/notifyTools.ts` |

**`consulter_agent(agent_id, message)`** fait ce que la suggestion ci-dessus
ne pouvait pas : obtenir la réponse du collègue **dans le même tour**, plutôt
que renvoyer l'utilisateur ouvrir une autre conversation. Il n'existe pas de
notion de « conversation entre agents » séparée — la question part par
`POST /api/agents/:id/chat` sur la conversation du collègue **avec le même
utilisateur**, avec son jeton (même principe que le reste des outils
d'agent : « une action se comporte exactement comme si l'utilisateur l'avait
faite lui-même »). La consultation est donc facturée normalement, aux
crédits du même tenant, et s'enregistre pour de vrai dans l'historique du
collègue — pas un aparté hors système.

Un seul niveau : l'en-tête `X-Agent-Delegation`, posé sur cet appel imbriqué,
retire `consulter_agent` des outils de ce tour côté route de chat
(`routes.ts`), quel que soit le réglage du collègue consulté. Sans ce
garde-fou, deux agents qui se renvoient la question boucleraient
indéfiniment, chaque tour étant facturé. `AgentChatResponse.consulted` fait
remonter qui a été consulté ; `AgentChat.tsx` bascule alors automatiquement
sur la conversation de ce collègue pour montrer sa réponse (après un court
délai, le temps de lire d'abord celle de l'agent interrogé) — c'est ce qui
« ouvre son onglet ».

**`publier_flux_activite(message)`** est le pendant pour un vrai utilisateur :
poster dans Notifications & Flux d'activité, sous le nom de l'agent
(`feed_posts.user_id`/`user_name`, validés côté serveur contre `agents` par
`as_agent_id` — jamais un nom envoyé tel quel). Aucun nouveau canal : même
table, même mécanique de mention (`@Prénom Nom`, `server/routes/activityFeed.ts`)
que le flux humain, donc les mêmes notifications système. `AgentContext.teamMembers`
(comme `colleagues`, toujours peuplé, sans condition de `context_scopes` : ce
sont des noms, pas une donnée métier) donne à l'agent le nom exact à
reprendre — la mention n'y répond qu'à une correspondance stricte avec
`profiles.name`.

### Recherche web des agents

`web_search_enabled` (`supabase/migrate_agent_web_search.sql`), une colonne de
plus sur `agents` réglable depuis `/agents/:id/edit`, off par défaut et jamais
héritée d'un template (même traitement que `web_fetch_enabled`). Contrairement
à `fetch_url` ou aux outils cartographiques, ce n'est PAS une déclaration de
fonction que `buildAgentTools()` ajoute et qu'`executeAgentAction()` exécute :
c'est le tool NATIF de recherche web du fournisseur IA actif du cabinet —
`google_search` chez Gemini, `web_search_20250305` chez Claude — exécuté côté
fournisseur. Ni Gemini ni Claude ne renvoient d'appel d'outil à notre charge
pour ça ; ils rendent directement une réponse déjà sourcée.

`LlmProvider.supportsWebSearch` (`llm/types.ts`) dit si le fournisseur actif
sait le faire ; `routes.ts` calcule `webSearchActive = caps.webSearch &&
!!provider.supportsWebSearch` une fois par requête et le passe à la fois à
`provider.chat({ ..., webSearch })` et à `buildAgentSystemPrompt()`, pour que
le prompt ne promette jamais une capacité que le tour n'aura pas.

**Mistral n'est pas de la partie.** `web_search`/`web_search_premium` de
Mistral n'existent que via son API Conversations (`/v1/conversations`) — sa
propre documentation précise que Chat Completions, l'endpoint que
`mistral.ts` appelle, ne les supporte pas : la réponse de Chat Completions ne
porte pas les références de résultat de recherche que ces tools renvoient.
`mistral.ts` ne déclare donc pas `supportsWebSearch`, et la capacité reste
sans effet — dégradé, mais honnête, plutôt qu'un réglage qui échouerait
silencieusement ou ferait échouer l'appel API — tant qu'un cabinet fait
tourner ses agents sur Mistral plutôt que sur Gemini ou Claude.

### Documents produits par un agent

`server/artifacts.ts` fabrique les fichiers demandés dans un bloc
```` ```artifact ```` (docx, pdf, xlsx, csv). Tous portent la charte du cabinet
lue dans `settings` par `server/agencyIdentity.ts` : logo et coordonnées en
en-tête, adresse et SIRET en pied de page, pagination « P1|2 » en bas à droite.
Ils suivent aussi le thème des documents du cabinet (`settings.document_theme` : police, accent, logo, tableaux,
texte du pied) par `AgencyIdentity.theme` ; voir `.claude/rules/exports-charte.md`. La copie du module de thème
du paquet (`server/documentTheme.ts`) doit rester identique à `src/lib/documentTheme.ts` (test de parité).

### Remplir un modèle Word (`fill_docx_template`) et affaire ouverte à l'écran

`fill_docx_template` (`docxFillTool.ts`, testé dans `tests/agentDocxFill.test.ts`) remplit un modèle `.docx` joint au chat ou rangé
sur une fiche, au lieu de « recopier le texte dans la conversation ». Exposé aux agents qui ont `docsRead` ET le scope `projects`, et donc aussi au MCP (`buildAgentTools(MCP_CAPS)`), comme `fill_pdf_form` ci-dessous.

- **Deux temps** : `inspect` rend les paragraphes numérotés (corps, tableaux, en-têtes, pieds), puis `fill` applique des
  modifications ciblées : `{ paragraph, replace }` (tout le paragraphe), `{ paragraph, find, replace }` ou `{ find, replace }`
  dans tout le document (400 au plus). Un texte coupé en plusieurs « runs » Word est retrouvé sur le texte complet du
  paragraphe ; un paragraphe modifié prend la mise en forme de son premier run, un paragraphe non ciblé n'est jamais touché.
- **Jamais d'écrasement** : le résultat est un NOUVEAU document (`« <nom> - rempli.docx »`, catégorie « Assistant IA », description
  « Généré par IA... à vérifier ») rangé par `POST /api/documents` sur l'affaire (`project_id` de l'appel, sinon celui du modèle).
  Ce qui ne correspond à rien est rapporté (`non_appliquees`), jamais passé sous silence ; aucune modification applicable : rien n'est déposé.
- **Limites** : `.docx` seulement (pas de `.doc`, ni de PDF), 15 Mo, cases à cocher et listes déroulantes par simple remplacement de
  texte (`☐` vers `☒`), pas d'image ni de champ de contenu. Les valeurs viennent de la fiche, d'un contact ou de la conversation :
  la règle de prompt (`docxFillSection`) interdit d'inventer une identité, une adresse, un montant ou une date.
- Le repère de chaque document joint porte désormais `[document_id: ...]` (`docContentsSection`), pour que l'agent l'appelle sans passer par `list_documents`.
- `GET /api/documents` accepte un filtre `id` (un seul document, sans relire toute la GED).

**`fill_pdf_form`** (`pdfFillTool.ts`, `tests/agentPdfFill.test.ts`) est le pendant pour un PDF à champs de formulaire (CERFA,
formulaires administratifs ; `pdf-lib`, AcroForm) : `inspect` rend les champs (nom, type, valeur, choix possibles, lecture seule),
`fill` pose `values: [{ field, value }]` (case : booléen ; liste ou choix unique : une option rendue par `inspect`, casse tolérée) et
range un NOUVEAU PDF (« <nom> - rempli.pdf »), qui reste modifiable (pas d'aplatissement). Un champ inexistant, en lecture seule ou à
choix invalide est rapporté (`non_appliquees`), jamais passé sous silence. **Un PDF sans champ (scan, PDF à plat) n'est pas rempli** :
l'outil le dit, l'agent propose un document à part (bloc `artifact`). Pas de repérage par coordonnées. Mêmes conditions d'exposition
que `fill_docx_template` (`docsRead` et scope `projects`) et mêmes limites (15 Mo, valeurs issues de la fiche, signature à la main).

**Un `system_prompt_override` ne retire plus ces capacités** : la section « génération de fichiers » (blocs `artifact`, `attach_to`)
et la règle de remplissage Word et PDF sont des constantes de module (`ARTIFACTS_SECTION`, `docxFillSectionFor`), reprises dans le
prompt réécrit comme dans le prompt généré. Avant, un agent au prompt personnalisé (Sophie) ne savait pas qu'il pouvait produire un
fichier et répondait « je ne peux pas générer de fichier Word » (`tests/agentPdfFill.test.ts`, bloc « agent au prompt personnalisé »).
La génération de documents depuis zéro (courrier, attestation, tableau) existait déjà par les blocs `artifact` (charte du cabinet) :
rien à ajouter côté serveur.

**Affaire ouverte à l'écran** : `active_project_id` n'était pris en compte que s'il avait la forme d'un identifiant hexadécimal, alors
que `projects.id` est un TEXT : pour une affaire dont l'identifiant n'était pas un UUID, l'agent ne recevait aucune affaire et
redemandait « quelle opération ? ». `isPlausibleProjectId` (`routes.ts`, `tests/agentActiveProject.test.ts`) n'écarte plus que ce
qui n'a pas la forme d'un identifiant ; le filtre par cabinet reste la vraie vérification.

### Connecteur MCP : changer d'agence sans reconnecter

Un architecte qui exerce dans plusieurs structures (AAZS, AACZ) change d'agence depuis le connecteur par trois outils
(`packages/archioffice-agents/src/server/mcp/agencyTools.ts`) : `list_agencies` (seulement les agences dont la personne est
membre, son rôle, l'agence active), `get_active_agency` et `switch_agency` (`agency_id` exact, ou `query` : nom, code court ou
sigle, ex. « AACZ »). Plusieurs correspondances : `needs_clarification` avec les candidats, rien n'est choisi.

- **Persistance** : `mcp_connections.active_tenant_id` (`supabase/migrate_mcp_active_agency.sql`), propre à UNE connexion.
  NULL = jamais changé : la connexion reste sur le cabinet du consentement (`tenant_id`, celui affiché dans l'interface
  web à ce moment), donc les liaisons existantes ne changent pas. Le cabinet affiché dans le navigateur n'est jamais relu.
  Le renouvellement du jeton conserve la sélection. Instance non migrée : `switch_agency` échoue proprement (rien ne change).
- **Droits revérifiés à chaque appel** (`resolveAccessToken`, annuaire `server/mcpAgencyDirectory.ts` sur
  `tenantMemberships.ts`) : la colonne est une préférence, jamais une autorisation. Appartenance perdue : `AGENCY_ACCESS_DENIED`
  sur les outils de données comme sur `/api` (403), sans repli sur une autre agence ; les trois outils d'agence restent utilisables
  pour en sortir. Codes : `AGENCY_UNKNOWN`, `AGENCY_ACCESS_DENIED`, `AGENCY_NOT_SELECTED`, `AGENCY_SWITCH_NOT_CONFIRMED`,
  `AGENCY_MISMATCH`, `AGENCY_CONFIRMATION_REQUIRED`.
- **Une agence stable par appel** (`mcp/dispatch.ts`) : instantané pris au début de l'appel, transmis aux appels internes par
  `X-Tenant-Id` ; le middleware `/api` n'accepte cet en-tête pour un jeton `mcp_at_` que si la personne est membre maintenant.
  Un `switch_agency` en cours d'exécution ne redirige donc pas un appel déjà démarré. Le ticket `create_upload_url` reprend ce même cabinet.
- **Garde-fou `agency_id`** sur chaque outil de données (refus si différent de l'agence active). Une fois qu'une connexion a
  changé d'agence, `confirm: true` EXIGE `agency_id`. Curseur de `list_projects` préfixé par le cabinet (`AGENCY_MISMATCH` ailleurs).
- **Réponses** : `_meta.agency` ({ id, name, slug }) toujours, champ `agency` en tête d'un résultat objet, second bloc de
  contenu pour une liste (le premier bloc garde sa forme). Instructions MCP : `MCP_INSTRUCTIONS` (`httpServer.ts`).
- Tests : `tests/mcpAgencySwitching.test.ts` (vrai endpoint `/mcp`, données fictives).

### Pièces jointes polymorphes et MCP

`documents` ne se rattachait jusqu'ici qu'à un projet (`project_id`) : une
fiche sans projet — un permis (PC/DP/AT), un appel d'offres, un devis — n'avait
aucun moyen de porter un fichier, alors que le cas déclencheur (un CERFA rempli
et ses notices sur une fiche `permits`) en avait justement besoin.
`supabase/migrate_documents_attachments.sql` ajoute `resource_type` (défaut
`'projects'`) et `resource_id`, backfillé depuis `project_id` : toute ligne
existante garde son sens, et l'onglet Documents d'une affaire continue de
filtrer par `project_id` sans y toucher. `mime_type`/`size_bytes` rejoignent
aussi `documents` elle-même (`document_versions` n'avait que `size_bytes`) :
les lire à la demande aurait voulu rouvrir la dernière version à chaque appel.

**`ATTACHABLE_RESOURCE_TYPES`** (`server/routes/documents.ts`) est une liste
explicite plutôt qu'un import d'`AGENT_RESOURCES` : certaines clés de ce
jeu-là (`references`, `articles_type`...) ont un `basePath` qui ne
correspond PAS au nom réel de leur table, et `assertTenantEntity()` prend le
nom de table tel quel — une liste vérifiée à la main évite un `.from()` sur
la mauvaise table. `POST /api/documents` valide `resource_id` avec
`assertTenantEntity` dès que `resource_type !== 'projects'`, exactement
comme le fait déjà `project_id`. Le dossier logique sur l'espace de stockage
du cabinet (`folderPathForResource`) niche sous le projet de la ressource
quand elle en porte un (un permis a toujours un `project_id`), et retombe
sur un sous-dossier nommé d'après la ressource sinon (devis, appels
d'offres, qui n'ont pas encore d'affaire).

**Classement GED d'une pièce de fiche** (`server/documentRecordProject.ts`, `RECORD_PHASES`) : `POST /api/documents` et
`/api/documents/link` déduisent `project_id` et `phase` de la fiche quand ils ne sont pas donnés (permis en PC, visas en VISA, OS et
réunions en DET, marchés en ACT, réceptions et réserves en AOR), pour l'écran comme pour le MCP. `resource_type` / `resource_id` sont
gardés : la pièce reste sur sa fiche et hors des partages d'affaire. `PUT` garde aussi ce lien tant que l'affaire visée est celle de la
fiche. Ajouter un type = une ligne dans `RECORD_PHASES` (la table doit porter `project_id`). Tests : `tests/documentRecordProject.test.ts`.

**Le MCP ArchiOffice** (`packages/archioffice-agents/src/server/mcp/tools.ts`)
gagne six outils écrits à la main — `upload_document`, `list_documents`,
`get_document`, `read_document`, `import_email_attachment`,
`delete_document` — aucun ne rentrant dans le moule générique
`create_record`/`update_record` (un upload porte un fichier binaire encodé
en base64, pas un objet JSON). Ils réutilisent tels quels
`POST/GET/DELETE /api/documents` : `upload_document`/`import_email_attachment`
partagent `depositDocument()`, qui reconstruit un `FormData`/`Blob` en
mémoire (Node 22, pas de dépendance ajoutée) plutôt que d'ouvrir une route
JSON parallèle, et `get_document`/`read_document` partagent
`downloadAttachedDocumentBytes()`, qui repasse par
`GET /api/storage/signed-url` (le même mécanisme que l'ouverture d'un
document côté navigateur) avant de retélécharger les octets — aucune
nouvelle route de lecture de fichier n'a donc été nécessaire.
`import_email_attachment` (voir « Lecture des pièces jointes de messagerie
par les agents » plus haut) est le seul des six à combiner cette écriture
avec une lecture côté messagerie (`mailAttachmentTools.ts`).
Limite commune 25 Mo (`MAX_MCP_FILE_BYTES`), plus basse que la limite serveur
(50 Mo, `server/documentUpload.ts`) : chez `upload_document`/`get_document`,
un fichier voyage en base64 dans l'appel JSON-RPC lui-même, environ un tiers
plus volumineux que l'original — `import_email_attachment`/`read_document`
n'ont pas ce détour (octets ou texte extrait directement) mais gardent la
même limite, par cohérence avec le reste de cette famille d'outils.
`delete_document` suit la même confirmation en deux temps que
`delete_record`/`consulter_agent` (`needs_confirmation` puis `confirm: true`)
— exception délibérée à la règle « jamais de suppression depuis une liaison
externe » : retirer UNE pièce jointe n'a pas les conséquences de supprimer
la fiche elle-même.

**Classement dans la GED** : la GED (`src/lib/gedView.ts`) classe sur `project_id` et `phase`, jamais sur
`resource_type`/`resource_id` ni sur `category` (libellé libre). `depositDocument()` et `PUT /mcp-upload/:ticket`
envoient donc `project_id = resource_id` quand la fiche est une affaire, et `phase` (paramètre facultatif de
`upload_document`, `create_upload_url`, `import_email_attachment`, contrôlé par `parsePhase`, copie de
`DOCUMENT_PHASES` vérifiée par `tests/mcpDocumentTools.test.ts`). Tout nouveau chemin de dépôt doit faire de même.
La réponse du dépôt et `list_documents` rendent `project_id` et `phase`. Une affaire archivée refuse le dépôt (409),
et `PUT /api/documents/:id` refuse aussi d'y déplacer un document. Déplacement groupé dans la GED :
`src/lib/gedMove.ts` et `MoveDocumentsDialog`. Reprise des anciens dépôts : `scripts/reprise-ged-mcp.ts`
(simulation par défaut).

`DOCUMENT_RESOURCE_TYPES` (mcp/tools.ts) est une copie à la main de
`ATTACHABLE_RESOURCE_TYPES` : ce paquet n'importe rien du serveur hôte (même
raison que la copie de `parseStorageRef` dans `context.ts`), donc pas de
source commune possible — les deux listes doivent être maintenues ensemble.

**Côté écran**, `src/components/ResourceAttachments.tsx` est le pendant
générique : liste/dépose/supprime les pièces jointes d'une fiche donnée
(`resourceType`/`resourceId`), câblé pour l'instant sur la fiche permis
(`ProjectDetail.tsx`, ligne dépliable). Les autres ressources attachables
pourront le réutiliser tel quel quand leur propre écran de détail existera.

### Historique des échanges avec les agents, classé par affaire

`supabase/migrate_agent_conversation_history.sql` ajoute à `agent_conversations` : `project_id` (affaire, `ON DELETE SET NULL`), `archived_at`,
`message_count`, `last_message_preview`. La conversation COURANTE d'un agent est celle dont `archived_at` est NULL (index unique partiel
`(agent_id, user_id)`) ; une personne peut donc avoir autant d'archives qu'elle veut par agent. Code : `server/conversationHistory.ts`
(routes et `findCurrentConversation`), écran `client/AgentHistory.tsx` (`/agents/historique`, lien dans `/agents` et dans l'en-tête du chat).

- **« Nouvelle discussion » archive** (`POST /api/agents/:id/conversation/new`) au lieu de supprimer ; une conversation vide est simplement retirée.
  `DELETE /api/agents/:id/conversation` ne vise plus que la conversation courante (écran de configuration de l'agent).
- **Classement par affaire** : posé d'office par la première affaire ouverte à l'écran (`active_project_id` du chat, déjà revérifié dans le
  cabinet), JAMAIS écrasé ensuite ; modifiable par `PATCH /api/agent-conversations/:id` (`project_id`, ou `null` = sans affaire ; affaire d'un
  autre cabinet : 400). Titre automatique = début du premier message.
- **Routes** (`/api/agent-conversations`) : liste (`project_id` ou `none`, `agent_id`, `q` sur titre, aperçu ET texte des messages), lecture
  d'une discussion, `PATCH`, `POST :id/resume` (la courante est archivée, l'archive devient courante), `DELETE :id` (définitif, messages compris).
  Toujours limitées à la personne ET au cabinet actif : jamais l'échange d'un autre, même du même cabinet.
- **Un échange sans réponse n'est pas enregistré** (voir le tour vide dans `routes.ts`).
- **Instance non migrée** : `findCurrentConversation` retombe sur l'ancienne règle (une ligne par agent et personne) et la mise à jour de
  l'historique se réduit à `updated_at` ; rien ne casse tant que la migration n'est pas jouée.
- **Durée de conservation** : `settings.agent_history_retention_days` (`supabase/migrate_agent_history_retention.sql`, `NULL` = sans limite, défaut ;
  7 à 3650 jours, hors bornes refusé en 400 par `PUT /api/settings`, `parseRetentionDays`). Réglée par un administrateur depuis `/agents/historique`
  (confirmation « danger » : suppression irréversible), lisible par tous les membres. La purge quotidienne (`server/agentHistoryRetention.ts`,
  `AGENT_HISTORY_RETENTION_INTERVAL_HOURS`, 24 h) supprime les discussions ARCHIVÉES dont `archived_at` dépasse la durée, messages d'abord (un échec
  laisse la discussion entière) ; la conversation en cours n'est jamais purgée, et reprendre une archive la sort de la purge. Un cabinet sans durée n'est jamais touché.
- Export et purge du cabinet vérifiés : `tenantExport.ts` lit `select(*)` sur `agent_conversations`, `agent_messages` et `settings` (les nouvelles colonnes et la durée sont donc exportées, test dans `tests/tenantExport.test.ts`) ; la purge supprime le cabinet et tout part en cascade (`tenant_id ON DELETE CASCADE`, `project_id` en `SET NULL` sans effet).
- **Colonne d'historique dans le chat** (`client/AgentHistorySidebar.tsx`, `tests/agentHistorySidebar.test.ts`) : à gauche de `/agents/:id/chat` à partir de `lg`, et dans le panneau flottant (`variant="panel"`, bouton « Historique des échanges ») : toutes les discussions de la personne (tous agents) regroupées par ancienneté, recherche différée, lien « Gérer » vers `/agents/historique`. Chaque ligne dit si l'agent y travaille, si une réponse est à lire ou si la demande a échoué. Une lecture en échec affiche « Réessayer », jamais « aucune discussion ».
- **Plusieurs discussions en parallèle** (`client/chatThreads.ts`, `client/useAgentThread.ts`) : l'état de chaque discussion (messages, question en attente, brouillon, pièces jointes, erreur) vit HORS des composants, rangé par identifiant de discussion. Règles à garder :
  - une réponse est rangée dans la discussion qui a posé la question, jamais dans « celle affichée » ; aucun écran ne garde ses propres `messages` ni n'interrompt une demande en se démontant ; une seule question à la fois PAR discussion ;
  - `POST /api/agents/:id/chat` reçoit `conversation_id` (vérifié : personne, agent et cabinet, sinon 404 `CONVERSATION_NOT_FOUND`), et répond `conversation_id`, `user_message_id`, `assistant_message_id` (dédoublonnage à la relecture). Sans identifiant (consultation entre agents), la discussion courante ;
  - « archivée » n'empêche pas de recevoir une réponse : l'index unique garde une seule discussion COURANTE par agent, celle ouverte en dernier. Aucune migration ;
  - la première question n'est enregistrée qu'avec sa réponse : le titre posé dès l'envoi et `active_ids` (corps de `conversation/new` et `resume`) empêchent `archiveCurrent` de supprimer une discussion « vide » où un agent travaille ;
  - la discussion affichée est dans l'adresse, `/agents/:id/chat?discussion=<id>` (`discussionPath`) ; l'ouvrir ne change pas `updated_at` ;
  - une réponse arrivée dans une discussion affichée nulle part est annoncée par `AgentPendingToasts` ; `resetChatThreads` vide tout à la déconnexion ;
  - les lectures rendent les DERNIERS messages (`readRecentMessages`), y compris les 20 donnés au modèle.
  Tests : `tests/agentChatPageControls.test.ts`, `tests/agentChatHistoryClassify.test.ts`, `e2e/agent-discussions.spec.ts`.
- Tests : `tests/agentConversationHistory.test.ts`, `tests/agentChatHistoryClassify.test.ts`, `tests/agentHistoryRetention.test.ts`, `tests/conversationResetUi.test.ts`.

### Chat des agents : pièces jointes, rappels, nouvelle discussion

Panneau (`AgentChat.tsx`) et page (`AgentChatPage.tsx`) partagent les mêmes briques. Règles à garder :

- **Trombone = menu** (`DocumentPicker`) : prendre une photo (`capture`, visible au doigt seulement, `pointer-coarse:`), choisir un fichier, ou reprendre un document de la GED. Le téléversement passe par `uploadChatDocument` (`chatUpload.ts`, `POST /api/documents`, catégorie « Assistant IA »). Avant, seul le glisser-déposer envoyait un fichier : rien n'existait sur téléphone. Les pièces jointes sont une rangée dans le flux (`AttachedDocChips`), pas une couche en position absolue.
- **Coller une image (Ctrl+V)** dans le champ de saisie, panneau et page : `imagesFromClipboard` (`chatUpload.ts`, testé dans `tests/chatPasteImages.test.ts`) extrait les images du presse-papiers, les renomme `capture-AAAAMMJJ-HHMMSS.png` (une capture arrive toujours sous « image.png ») et les téléverse comme le trombone (`uploadChatDocument`, pastille de pièce jointe). Un collage de texte n'est jamais intercepté.
- **Contrôles de saisie à 44 px** (trombone, micro, champ, envoi) sur un même axe ; libellé du champ « Votre message… » (16 px au doigt, donc on raccourcit le texte plutôt que la police).
- **Rappels IA repliés** derrière une ligne d'alerte avec une flèche (état mémorisé dans `localStorage`, `agent_chat_suggestions_open`) ; cliquer « Rédiger un rappel » referme la liste et remplit le champ.
- **« Nouvelle discussion »** (clé `agent_chat_clear`, bouton d'en-tête ; **icône seule dans le panneau flottant** (libellé en infobulle `title` et en `aria-label`, zone de touche de 44 px), **icône et texte dans la page `/agents/:id/chat`**) **archive** la conversation en cours, sans confirmation puisque rien n'est supprimé, y compris pendant que l'agent y travaille (elle part dans l'historique, voir « Historique des échanges avec les agents, classé par affaire »).
- **Bouton « Arrêter »** (`ChatRequestStatus`) : petite pastille, zone de touche de 44 px par `before:-inset-2`.
- **Le bouton flottant « Assistants IA » est masqué sur `/agents/:id/chat`** (il recouvrait l'envoi). Le panneau se tient 88 px au-dessus du bas, au-dessus de la pastille mobile de 60 px (`MobileShortcutBar`, boutons de 48 px).

### Écriture des textes du CCTP par les agents et le MCP (`manage_cctp`)

`manage_cctp` (`projectWorkTools.ts`, scope `projects`, donc aussi exposé au MCP) est le pendant de `manage_dpgf` pour le
TEXTE du CCTP : client de `POST /api/projects/:id/cctp/textes` (`server/routes/dpgf.ts`), appliqué par
`server/cctpTextes.ts` (pur, `tests/cctpTextes.test.ts`), même verrou et même relecture que `.../dpgf/lignes`.

- **Actions** : `set_texte` et `append_texte` (cible `lot`, `chapitre` ou `article`, 20 000 caractères au plus, `[b]` pour le
  gras), `add_articles` (jusqu'à 100, sans quantité ni prix ; dans un chapitre `cctpOnly` ou avec `cctp_only`, ni unité).
- **Jamais de perte silencieuse** : `set_texte` sur un texte existant exige `remplacer: true` ; l'outil fait d'abord un
  `dry_run` et renvoie `needs_confirmation` (ancien et nouveau texte) avant `confirm: true`. `append_texte` ajoute à la suite.
- **Marqueur « en cours »** posé par une personne : 409, `forcer: true` seulement sur demande explicite.
- Quantités et prix restent à `manage_dpgf` : cet outil n'en écrit jamais.

### Lecture paginée du CCTP, du DPGF et du BPU (`read_cctp`, `read_dpgf`, `read_bpu`)

Incident de novembre 2026 : « articles incomplets en lecture MCP ». `read_cctp` plafonnait un lot à 60 articles et chaque texte à
1 200 caractères, sans le dire : les chapitres suivants sortaient avec `articles: []` et le modèle prenait la tranche pour le tout.
`read_dpgf` et `read_bpu` s'arrêtaient à 120 lignes avec un simple `tronque`. Les trois outils (`projectDocTools.ts`, exposés au MCP
par `buildAgentTools(MCP_CAPS)`) suivent désormais une règle commune, à ne pas défaire : **une lecture coupée se dit et se reprend**.

- **Totaux exacts, toujours** : `nb_articles_total` / `nb_articles_retournes` (CCTP), `nb_lignes_total` / `nb_lignes_retournees`
  (DPGF), `nb_articles_lot_total` / `nb_articles_retournes` (BPU). Tous les articles sont comptés, même ceux qui ne sont pas rendus.
- **Pagination** : le CCTP rend ses articles dans un budget de 60 000 caractères par appel (`MAX_CHARS_PER_CALL`, environ 15 000
  jetons), le DPGF et le BPU dans la limite de 300 lignes (`MAX_LIGNES_PER_LOT`). Au-delà, `tronque: true` et
  `suite: { offset, consigne }` : rappeler l'outil avec le même `lot` et cet `offset`, jusqu'à ce que `tronque` disparaisse. Un
  modèle ne conclut jamais sur une lecture `tronque`.
- **`read_cctp` : deux paramètres de plus** : `chapitre` (numéro ou titre, pour ne lire que lui) et `article` (numéro, avec `lot` :
  texte intégral jusqu'à 30 000 caractères, `MAX_FULL_ARTICLE_CHARS`). Un texte coupé à 1 200 caractères en lecture de lot porte
  `longueur_totale` et `texte_complet`, qui nomme l'appel à faire pour le lire en entier.
- **Ce que compte `offset`** : les articles terminaux pour le CCTP et le BPU (une ligne à sous-articles ne compte pas), toutes les
  lignes y compris les parents pour le DPGF. Pour le CCTP, il est relatif aux chapitres sélectionnés.
- Tests : `tests/agentAutonomy.test.ts` (lot de 151 articles relu page par page jusqu'au dernier, chapitre seul, article entier).
  Toute nouvelle limite sur une lecture doit livrer, avec elle, son total et sa reprise.

### Modifications d'agent à valider ou annuler (CCTP et DPGF)

Une écriture d'agent dans le CCTP (`POST /api/projects/:id/cctp/textes`) ou le DPGF (`.../dpgf/lignes`) est journalisée
dans `agent_changes` (`supabase/migrate_agent_changes.sql`, `server/agentChanges.ts`) : l'état AVANT du document
(`before_data`) et l'empreinte de l'état APRÈS (`after_hash`). La réponse de l'outil porte `change_id`. Un aperçu
(`dry_run`) ne journalise rien ; la journalisation est en meilleur effort (instance sans la table : l'écriture reste valable).

- **Routes** (`server/routes/agentChanges.ts`, limitées au cabinet ET à la personne dont le jeton a servi) :
  `GET /api/agent-changes/pending` (jamais le contenu du document), `POST .../:id/validate` (accusé, vide `before_data`),
  `POST .../:id/revert` (restaure `before_data`).
- **Annuler ne remplace jamais le travail d'une personne** : le document actuel doit avoir exactement l'empreinte laissée par
  l'agent, sinon 409 `DOC_CHANGED`. Sans `before_data` (document de plus de 4 millions de caractères, `MAX_SNAPSHOT_CHARS`),
  409 `NOT_REVERTIBLE` : valider reste possible. L'annulation passe par le même verrou par DPGF que les écritures (`sousVerrou`).
- **Écran** : toast animé depuis le badge Agents (`AgentPendingToasts.tsx`, « Valider » et « Annuler la modification »),
  pastille du badge = missions + modifications, magasin `src/lib/agentChangesStore.ts` (relecture toutes les 60 s et après
  chaque réponse d'un agent). Seul le DPGF/CCTP est couvert ; `create_record` et `update_record` ne sont pas journalisés.
- Tests : `tests/agentChanges.test.ts`, `src/lib/__tests__/agentPending.test.ts`.

## Groupes WhatsApp archivés dans une affaire (Evolution API)

Un groupe WhatsApp se rattache à une affaire ; ses messages sont archivés et ses fichiers déposés dans les Documents
(`supabase/migrate_whatsapp_groups.sql`, `server/whatsappIngest.ts`, `server/routes/whatsapp.ts`).

- **Passerelle** : une instance Evolution API par cabinet (compte WhatsApp lié par QR code, donc non officiel : risque de
  blocage du compte, confirmé par `accept_risk: true` à la création). Evolution appelle
  `POST /api/whatsapp/webhook/:jeton` (événement `messages.upsert`), sans JWT : c'est le jeton du cabinet, dans l'adresse,
  qui authentifie (`AUTH_EXEMPT`). Seule son empreinte sha256 est conservée (`whatsapp_connections`), rendue en clair une seule fois ;
  le renouveler invalide l'ancienne adresse.
- **Rattachement par l'identifiant du groupe** (`…@g.us`), jamais par son nom : `whatsapp_groups` (unique par cabinet), un groupe
  non rattaché ou désactivé est ignoré. Les conversations privées sont toujours ignorées.
- **Idempotence** : unicité `(group_id, wa_message_id)`, le même événement livré deux fois n'est ni réenregistré ni redéposé. La route répond
  toujours 200 (pas de réessais en boucle) ; un fichier non repris est noté sur le message (`media_status` `failed` ou `skipped`).
- **Fichiers** : `base64` de l'événement, sinon `EVOLUTION_API_URL` + `EVOLUTION_API_KEY` (`getBase64FromMediaMessage`). Plafond 50 Mo, mêmes
  extensions interdites que le dépôt manuel, quota de documents respecté. Rangés dans `Général/WhatsApp`, auteur « Nom (WhatsApp) ».
- **Reste à faire** : écran de réglages (activation, avertissement, QR code), fil visible dans la fiche affaire, création automatique de l'instance Evolution.
- Tests : `tests/whatsapp.test.ts`.
