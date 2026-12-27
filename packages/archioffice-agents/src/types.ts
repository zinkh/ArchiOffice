// ── Shared types for @zinkh/archioffice-agents ───────────────────────────────

export type AgentContextScope = 'meetings' | 'contacts' | 'projects' | 'documents' | 'tasks' | 'firm_knowledge';

// Write permissions — separate from context_scopes (read-only) so an agent
// can be given data access without automatically being able to write.
// One scope = one resource = the same create/update/delete surface a human
// has in that section of the app, exposed to the agent via the app's own
// REST API (see server/tools.ts) so behavior always matches the UI exactly.
export type AgentActionScope = string;

export interface AgentResourceDef {
  key: string;
  label: string;
  basePath: string;
  create: boolean;
  update: boolean;
  delete: boolean;
  /** Whether GET basePath returns the full tenant list — needed for the
   * duplicate check on create and for search_records. False for resources
   * whose list endpoint is scoped by a path param instead (e.g. per-project). */
  list: boolean;
  /** Field holding this resource's "name" for duplicate detection and search
   * (e.g. title, name). Omit if there's no natural identity field — the
   * duplicate check and search_records are then skipped for that resource.
   * Contacts are special-cased (company_name, else first_name + last_name). */
  identityField?: string;
  /** Human-readable field hint injected into the agent's system prompt. */
  fields: string;
  /**
   * Colonnes réellement acceptées. Un modèle qui ne connaît pas une ressource
   * invente volontiers un schéma plausible (validity_period, payment_terms,
   * phases...) : ces champs partaient jusqu'ici tels quels vers l'API, qui les
   * rejetait avec une erreur que le modèle ne pouvait pas relier à un champ
   * précis. Ils sont désormais écartés avant l'appel et rapportés, plutôt que
   * de faire échouer toute l'écriture.
   */
  knownFields: string[];
  /** Champs sans lesquels l'appel échouerait côté serveur. */
  required?: string[];
  /**
   * Valeurs canoniques d'un champ à choix fermé. La casse est normalisée avant
   * l'envoi : un modèle qui écrit « draft » là où l'API attend « Draft »
   * respecte le vocabulaire documenté, il ne se trompe que de forme.
   */
  enums?: Record<string, string[]>;
  /**
   * Valeurs posées quand le champ est absent. '@today' et '@today+N' sont
   * résolus à l'exécution en date ISO. Un défaut appliqué est toujours
   * rapporté au modèle, pour qu'il le dise à l'utilisateur.
   */
  defaults?: Record<string, string | number>;
  /**
   * Noms de champ que les modèles devinent volontiers (client_phone, zone...)
   * et le champ réel vers lequel ils sont redirigés. Jamais écrasé : si le
   * champ réel est aussi fourni, c'est lui qui gagne.
   */
  fieldAliases?: Record<string, string>;
  /**
   * Ressource dont la liste se lit PAR PARENT (GET basePath?<listParam>=<id>) et non pour tout
   * le cabinet (pièces d'un appel d'offres, concurrents...). search_records, get_record et la
   * lecture avant modification exigent alors parent_id ; sans lui l'agent ne pourrait ni
   * retrouver l'identifiant d'une ligne ni la supprimer.
   */
  listParam?: string;
  /**
   * Le PUT de la route réécrit les colonnes absentes du corps (à null ou à leur défaut).
   * update_record relit alors l'enregistrement et fusionne les champs fournis par-dessus, pour
   * que « ne modifier qu'un champ » reste vrai.
   */
  mergeOnUpdate?: boolean;
  /**
   * La route de liste est paginée côté serveur (50 lignes par défaut, triées par usage) : une fiche
   * récente reste hors de la première page, et chercher ou relire par la liste ne la retrouve jamais.
   * Ces paramètres permettent de demander au serveur la recherche, l'identifiant et la taille de page.
   */
  listLookup?: { search?: string; ids?: string; limit?: number };
  /** Liste lue sur une autre route que basePath (le catalogue d'inspirations), et clé du tableau dans sa réponse. */
  listPath?: string;
  listKey?: string;
}

export const AGENT_RESOURCES: AgentResourceDef[] = [
  { key: 'contacts', label: 'Contacts', basePath: '/api/contacts', create: true, update: true, delete: true, list: true,
    knownFields: ['company_name', 'first_name', 'last_name', 'email', 'phone', 'category', 'address', 'city', 'zip', 'notes', 'website', 'siret', 'corps_etat', 'specialite',
      'job_title', 'department', 'phone_mobile', 'phone_work', 'email_work'],
    fields: 'company_name, first_name, last_name, job_title (poste / fonction dans la société, synchronisé avec le champ « Titre » de Google Contacts : ne le mets JAMAIS dans notes), department (service), email, email_work, phone, phone_mobile, phone_work, category, address, city, zip, notes, website, siret (14 chiffres), corps_etat (tableau de textes, entreprises : ["Couverture", "Bardage"]), specialite (tableau de textes, bureaux d\'études : ["Structure"]). ' +
      "Un contact identifie soit une personne (first_name* + last_name*), soit une société/un bureau d'études (company_name* seul, sans personne nommée) — " +
      "l'un des deux est obligatoire, mais jamais les deux ensemble ne sont requis. Pour un contact 'entreprise' (bureau d'études, société), " +
      "renseigne uniquement company_name (+ email/phone/adresse si connus) : ne laisse jamais un ajout de contact bloqué faute d'un prénom/nom de personne que la source ne fournit pas." },
  // Delete only actually succeeds server-side while status is Draft — a
  // proposal that's already been sent can't be deleted, only rejected.
  { key: 'proposals', label: 'Devis', basePath: '/api/proposals', create: true, update: true, delete: true, list: true, identityField: 'title',
    knownFields: [
      'title', 'client_id', 'type_moa', 'amount', 'status', 'description', 'notes', 'reference', 'vat_rate',
      // Opération : le terrain, le programme et le coût des travaux se saisissent ICI, sur la proposition
      // (ils passent à l'affaire à l'acceptation) : pas besoin de créer un « projet » avant l'accord du client.
      'projet_detail', 'type_projet', 'categorie_projet', 'surface_plancher', 'surface_plancher_ext', 'construction_cost',
      'adresse_terrain', 'cp_ville_terrain', 'ref_cadastrale', 'zone_plu', 'surface_parcelle',
      // Maître d'ouvrage
      'is_entreprise', 'nom_societe', 'rcs', 'representant', 'qualite',
      'adresse_client', 'cp_client', 'ville_client', 'telephone', 'portable', 'email_client',
    ],
    required: ['title'],
    enums: { status: ['Draft', 'Sent', 'Accepted', 'Rejected'], type_moa: ['prive', 'public', 'copropriete'] },
    defaults: { status: 'Draft', amount: 0 },
    fieldAliases: {
      programme: 'projet_detail', address: 'adresse_terrain', adresse: 'adresse_terrain', adresse_projet: 'adresse_terrain',
      parcelle: 'ref_cadastrale', surface_terrain: 'surface_parcelle', budget_travaux: 'construction_cost', cout_travaux: 'construction_cost',
      client_email: 'email_client', client_phone: 'telephone', client_telephone: 'telephone', client_mobile: 'portable',
      client_address: 'adresse_client', client_zip: 'cp_client', client_city: 'ville_client',
    },
    fields: 'title*, client_id (id du contact, à créer avant si besoin), amount (honoraires HT), status (Draft/Sent/Accepted/Rejected), description, notes, vat_rate, type_moa (prive/public/copropriete : un marché public accepté ne crée pas de contrat automatique). ' +
      'Opération : projet_detail (programme), type_projet, categorie_projet, surface_plancher, construction_cost (coût prévisionnel des travaux). ' +
      'Terrain : adresse_terrain, cp_ville_terrain, ref_cadastrale, zone_plu, surface_parcelle. ' +
      "Maître d'ouvrage : adresse_client, cp_client, ville_client, telephone, portable, email_client, is_entreprise, nom_societe, rcs, representant, qualite. " +
      "Une proposition d'honoraires (devis) se crée ICI et jamais dans « projects », réservé aux affaires acceptées. " +
      "La répartition des honoraires par mission et par tranche s'écrit avec l'outil manage_fee_distribution, jamais avec update_record." },
  { key: 'projects', label: 'Projets', basePath: '/api/projects', create: true, update: true, delete: true, list: true, identityField: 'name',
    knownFields: [
      'name', 'client', 'status', 'client_id', 'budget', 'category', 'start_date', 'end_date', 'description', 'address', 'ref_cadastrale',
      // Terrain
      'adresse_terrain', 'cp_ville_terrain', 'ban_id_terrain', 'city_code_terrain', 'surface_parcelle', 'surface_plancher', 'surface_plancher_ext', 'zone_plu', 'secteur_abf',
      // Opération
      'programme', 'type_projet', 'categorie_projet', 'num_permis_construire', 'date_depot_pc',
      // Maître d'ouvrage
      'adresse_client', 'cp_client', 'ville_client', 'telephone', 'portable', 'email_client',
      'client_siret', 'client_vat_number', 'is_public_client', 'is_entreprise', 'nom_societe', 'rcs', 'representant', 'qualite',
      // Fiche : identification, suivi, ERP
      'is_chantier', 'is_complete_mission', 'reference', 'project_code', 'project_manager', 'surface', 'progression',
      'nom_etablissement', 'type_et_cat', 'surface_erp', 'effectif_public', 'effectif_personnel',
    ],
    required: ['name', 'client'],
    enums: { status: ['Planning', 'In Progress', 'Completed', 'On Hold'] },
    defaults: { status: 'Planning' },
    fieldAliases: {
      client_email: 'email_client', email_moa: 'email_client', client_phone: 'telephone', client_telephone: 'telephone',
      client_mobile: 'portable', client_address: 'adresse_client', client_zip: 'cp_client', client_city: 'ville_client',
      permit_number: 'num_permis_construire', numero_permis: 'num_permis_construire', permit_filing_date: 'date_depot_pc',
    },
    fields: 'name*, client*, status (Planning/In Progress/Completed/On Hold), client_id, budget, category, start_date, end_date, description, address, ref_cadastrale (référence cadastrale du terrain). ' +
      'Terrain : adresse_terrain, cp_ville_terrain, ban_id_terrain, city_code_terrain, surface_parcelle, surface_plancher, surface_plancher_ext, zone_plu, secteur_abf. ' +
      'Opération : programme, type_projet, categorie_projet, num_permis_construire, date_depot_pc (AAAA-MM-JJ). ' +
      "Maître d'ouvrage : adresse_client, cp_client, ville_client, telephone, portable, email_client (alias accepté : client_email), client_siret, client_vat_number, is_public_client, is_entreprise, nom_societe, rcs, representant, qualite. " +
      "Fiche : is_chantier (l'opération est au stade chantier), is_complete_mission, reference, project_code, project_manager, surface, progression, nom_etablissement, type_et_cat, surface_erp, effectif_public, effectif_personnel. " +
      "Les listes rattachées ne passent pas par update_record : lots (manage_project_lots), intervenants (manage_project_stakeholders), cotraitants (manage_project_cotraitants), équipe (manage_project_members). Les montants d'honoraires et le coût des travaux viennent du contrat MOE lié (contrats_moe). " +
      "Fiche : is_chantier (l'opération est au stade chantier), is_complete_mission, reference, project_code, project_manager, surface, progression, nom_etablissement, type_et_cat, surface_erp, effectif_public, effectif_personnel. " +
      "Les listes rattachées ne passent pas par update_record : lots (manage_project_lots), intervenants (manage_project_stakeholders), cotraitants (manage_project_cotraitants), équipe (manage_project_members). Les montants d'honoraires et le coût des travaux viennent du contrat MOE lié (contrats_moe). " +
      "Une mise à jour (update_record) ne touche que les champs fournis : pas besoin de renvoyer name/client pour ne changer qu'un seul champ." },
  { key: 'references', label: 'Références (portfolio, hors projets actifs)', basePath: '/api/references/custom', create: true, update: true, delete: true, list: true, mergeOnUpdate: true, identityField: 'name',
    knownFields: ['name', 'client', 'category', 'end_date', 'surface', 'budget', 'status', 'description', 'location', 'start_date', 'project_manager', 'construction_cost', 'remuneration', 'fee_rate', 'progression'],
    required: ['name'],
    enums: { status: ['Completed', 'In Progress', 'Planning'] },
    defaults: { status: 'Completed' },
    fields: 'name*, client, category, end_date, surface, budget, status (Completed/In Progress/Planning), description, location, start_date, project_manager, construction_cost, remuneration, fee_rate, progression. ' +
      'À utiliser quand l\'utilisateur demande d\'ajouter une "référence" (réalisation passée pour la page Références, sans suivi de tâches/factures) — PAS la ressource "projects", réservée aux projets actifs suivis par le cabinet.' },
  { key: 'tenders', label: "Appels d'offres", basePath: '/api/tenders', create: true, update: true, delete: true, list: true, mergeOnUpdate: true, identityField: 'title',
    knownFields: ['title', 'client', 'submission_deadline', 'status', 'description', 'notes', 'value', 'type', 'ville_execution'],
    required: ['title', 'client', 'submission_deadline'],
    enums: { status: ['Draft', 'Submitted', 'Won', 'Lost'] },
    defaults: { status: 'Draft' },
    fields: "title*, client*, submission_deadline*, status (Draft/Submitted/Won/Lost), description, notes, value, ville_execution" },
  // Seul un brouillon se supprime (le serveur refuse le reste : une facture envoyée s'annule par un avoir)
  // et le numéro n'est jamais écrit par l'agent : il est attribué par le système ou par le connecteur comptable.
  { key: 'invoices', label: 'Factures', basePath: '/api/invoices', create: true, update: true, delete: true, list: true,
    knownFields: ['status', 'title', 'project_id', 'client_id', 'amount', 'tax_amount', 'total_amount', 'due_date', 'issue_date', 'description', 'vat_rate', 'invoice_type', 'mission_id', 'mission_name', 'advancement_pct', 'phases', 'items'],
    enums: { status: ['Draft', 'Sent', 'Paid', 'Overdue'], invoice_type: ['standard', 'acompte'] },
    defaults: { status: 'Draft' },
    fields: 'status (Draft/Sent/Paid/Overdue), title, project_id, client_id (Maître d\'ouvrage, fiche contact), amount (total HT), tax_amount, total_amount (TTC), vat_rate (%), due_date, issue_date (AAAA-MM-JJ ; échéance calculée d\'après le délai de paiement du cabinet si absente), description, ' +
      "invoice_type (standard/acompte), mission_name et advancement_pct (acompte sur une mission), " +
      "items ([{description, quantity, unit_price (HT), vat_rate}] : les lignes de la facture), phases ([{phase_id, phase_name, avancement_pct, montant_phase}]). " +
      "Une facture générée depuis une note d'honoraires passe par create_invoice_from_note. Une facture déjà envoyée ou numérotée par le connecteur comptable ne se modifie ni ne se supprime ; ne passe jamais un numéro de facture." },
  { key: 'articles_type', label: "Bibliothèque d'ouvrages", basePath: '/api/price-library', create: true, update: true, delete: true, list: true, identityField: 'designation',
    listLookup: { search: 'q', ids: 'ids', limit: 200 },
    // La ressource 'specifications' (anciennes fiches CCTP, table et route
    // /api/specifications) a été retirée du système — voir CLAUDE.md, « Le
    // CCTP n'est pas un document séparé » : elle n'était plus le CCTP réel
    // depuis longtemps (write_dpgf_article, capacité docsWrite, est le seul
    // moyen d'écrire un CCTP/DPGF) et avait causé l'incident du 7 septembre
    // 2026 (19 fiches créées pour rien en réponse à des demandes qui
    // visaient en réalité CETTE ressource, articles_type — un agent qui
    // « intègre les articles d'un document à la bibliothèque » crée un
    // enregistrement par article ici, jamais un CCTP par chapitre).
    knownFields: ['designation', 'unite', 'prix_unitaire', 'categorie', 'lot_type', 'description', 'notes', 'origine', 'code'],
    required: ['designation'],
    enums: { origine: ['reference', 'saisie', 'bpu', 'offre', 'import'] },
    defaults: { origine: 'saisie' },
    fields: "désignation*, unité, prix_unitaire, catégorie, lot_type (corps de métier), description, notes, origine (reference/saisie/bpu/offre/import), code" },
  { key: 'tasks', label: 'Tâches', basePath: '/api/tasks', create: true, update: true, delete: true, list: true, identityField: 'title',
    knownFields: ['title', 'description', 'start_date', 'end_date', 'due_date', 'project_id', 'status', 'priority', 'assignee_id', 'progress', 'dependencies'],
    required: ['title'],
    enums: { status: ['todo', 'in_progress', 'review', 'done'], priority: ['low', 'normal', 'high', 'urgent'] },
    // start_date et end_date sont NOT NULL en base : sans valeur, l'insertion
    // échoue avec une erreur Postgres que le modèle ne peut pas interpréter.
    // Une tâche créée aujourd'hui pour dans deux semaines est le défaut
    // raisonnable, et il est rapporté à l'utilisateur.
    //
    // `description` était annoncée ici bien avant d'exister : ni la table ni
    // POST /api/tasks ne la stockaient, le champ était donc silencieusement
    // perdu. migrate_add_task_management.sql l'a ajoutée, avec priority et
    // assignee_id.
    defaults: { status: 'todo', priority: 'normal', start_date: '@today', end_date: '@today+14' },
    fields: 'title*, description, start_date (défaut : aujourd\'hui), end_date (défaut : dans 14 jours), due_date, project_id (laisser vide pour une tâche interne au cabinet), status (todo/in_progress/review/done), priority (low/normal/high/urgent), assignee_id (identifiant d\'un membre de l\'équipe)' },
  { key: 'phone_calls', label: 'Appels téléphoniques', basePath: '/api/phone-calls', create: true, update: true, delete: true, list: true, identityField: 'subject',
    knownFields: ['subject', 'direction', 'called_at', 'duration_minutes', 'caller_name', 'caller_company', 'caller_phone', 'caller_email', 'contact_id', 'project_id', 'notes', 'assignee_id', 'status', 'priority', 'callback_due'],
    required: ['subject'],
    enums: { direction: ['entrant', 'sortant'], status: ['a_traiter', 'en_cours', 'traite'], priority: ['low', 'normal', 'high', 'urgent'] },
    // called_at est posé par le serveur (maintenant) quand il manque ; l'agent
    // ne doit pas l'inventer. Le PUT de la route est partiel : pas de mergeOnUpdate.
    defaults: { direction: 'entrant', status: 'a_traiter', priority: 'normal' },
    fields: 'subject* (objet de l\'appel), direction (entrant/sortant), called_at (date et heure ISO, défaut : maintenant), duration_minutes, caller_name, caller_company, caller_phone, caller_email, contact_id, project_id (laisser vide si aucune affaire), notes, assignee_id (identifiant d\'un membre de l\'équipe à qui attribuer l\'appel : il est prévenu), status (a_traiter/en_cours/traite), priority (low/normal/high/urgent), callback_due (YYYY-MM-DD, rappel souhaité)' },
  { key: 'milestones', label: 'Jalons', basePath: '/api/milestones', create: true, update: true, delete: true, list: true, mergeOnUpdate: true, identityField: 'title',
    knownFields: ['title', 'due_date', 'project_id', 'status'],
    required: ['title', 'due_date'],
    fields: 'title*, due_date*, project_id, status' },
  { key: 'meetings', label: 'Réunions', basePath: '/api/meetings', create: true, update: true, delete: true, list: true, mergeOnUpdate: true, identityField: 'title',
    knownFields: ['title', 'date', 'type', 'project_id', 'proposal_id', 'tender_id', 'notes'],
    required: ['title', 'date'],
    enums: { type: ['projet', 'visite_candidature', 'visite_proposition'] },
    defaults: { type: 'projet' },
    // Les comptes-rendus de chantier de l'onglet DET vivent dans site_reports,
    // pas dans meetings. L'outil create_site_report les crée explicitement.
    fields: "title*, date*, type (projet/visite_candidature/visite_proposition), project_id, proposal_id (devis), tender_id (appel d'offres), notes (compte-rendu). Recherche : par titre, date, ou nom/adresse de l'affaire, du devis ou de l'appel d'offres rattaché. Réunion classique uniquement : pour une réunion/visite de chantier ou un CR dans l'onglet DET, utiliser create_site_report." },
  { key: 'contrats_moe', label: 'Contrats MOE', basePath: '/api/contrats_moe', create: true, update: true, delete: true, list: true, identityField: 'intitule_projet',
    knownFields: ['client_id', 'project_id', 'type_contrat', 'type_moa', 'montant_honoraires', 'intitule_projet', 'status', 'adresse_travaux', 'notes', 'numero', 'missions_list'],
    enums: { status: ['Brouillon', 'Envoyé', 'Signé', 'Résilié'] },
    defaults: { status: 'Brouillon' },
    fields: 'intitule_projet, client_id, project_id, type_contrat, type_moa, montant_honoraires, status (Brouillon/Envoyé/Signé/Résilié), adresse_travaux, notes, ' +
      "missions_list (tableau complet des missions : [{id, name, pct (part des honoraires en %), incluse (true/false), category (base/exe/complementaire)}] ; il REMPLACE la liste existante, relis-la d'abord avec get_record)" },
  { key: 'ordres_de_service', label: 'Ordres de service', basePath: '/api/ordres_de_service', create: true, update: true, delete: true, list: true, mergeOnUpdate: true, identityField: 'title',
    knownFields: ['os_number', 'title', 'date', 'project_id', 'description', 'lot', 'entreprise', 'objet', 'type', 'status'],
    required: ['os_number', 'title', 'date'],
    fields: 'os_number*, title*, date*, project_id, description, lot, entreprise, objet' },
  { key: 'visas', label: 'Visas', basePath: '/api/visas', create: true, update: true, delete: true, list: true, mergeOnUpdate: true, identityField: 'title',
    knownFields: ['title', 'date', 'project_id'],
    required: ['title', 'date'],
    fields: 'title*, date*, project_id' },
  { key: 'receptions', label: 'Réceptions', basePath: '/api/receptions', create: true, update: true, delete: true, list: true, mergeOnUpdate: true,
    knownFields: ['date', 'type', 'project_id', 'has_reserves', 'reserves_count'],
    required: ['date', 'type'],
    fields: 'date*, type*, project_id' },
  { key: 'reserves', label: 'Réserves', basePath: '/api/reserves', create: true, update: true, delete: true, list: true, mergeOnUpdate: true, identityField: 'title',
    knownFields: ['title', 'project_id', 'reception_id', 'batiment', 'local', 'status', 'lots', 'entreprises', 'due_date'],
    required: ['title'],
    defaults: { status: 'A faire' },
    fields: 'title*, project_id, batiment, local, status, lots, entreprises, due_date' },
  // GET /api/marches-entreprises/:projectId is project-scoped, not a tenant-wide list.
  { key: 'marches_entreprises', label: 'Marchés entreprises', basePath: '/api/marches-entreprises', create: true, update: true, delete: true, list: false,
    knownFields: ['project_id', 'entreprise_nom', 'lot_numero', 'lot_titre', 'montant_ht'],
    required: ['project_id', 'entreprise_nom'],
    fields: 'project_id*, entreprise_nom*, lot_numero, lot_titre, montant_ht' },
  { key: 'notes_honoraires', label: "Notes d'honoraires", basePath: '/api/notes_honoraires', create: true, update: true, delete: true, list: true, identityField: 'objet',
    knownFields: ['project_id', 'contrat_id', 'numero', 'date', 'objet', 'montant_ht', 'status', 'tva_rate'],
    defaults: { status: 'Brouillon' },
    fields: 'project_id, contrat_id, numero, date, objet, montant_ht' },
  // GET /api/permits?project_id=... est filtré par projet côté client, mais
  // renvoie bien la liste complète du cabinet sans le paramètre (list: true) —
  // nécessaire pour search_records et la détection de doublons.
  { key: 'permits', label: 'Permis (PC/DP/AT)', basePath: '/api/permits', create: true, update: true, delete: true, list: true, mergeOnUpdate: true, identityField: 'reference',
    knownFields: ['project_id', 'type', 'reference', 'submission_date', 'decision_date', 'status', 'notes'],
    required: ['project_id', 'type'],
    enums: { type: ['PC', 'DP', 'AT'], status: ['en_instruction', 'accorde', 'refuse', 'recours'] },
    defaults: { status: 'en_instruction' },
    fields: 'project_id*, type* (PC/DP/AT), reference (numéro de permis), submission_date, decision_date, status (en_instruction/accorde/refuse/recours), notes. ' +
      "Utilise cette ressource pour le numéro, la date de dépôt/décision et le statut d'un permis — jamais la description du projet, qui n'est pas exploitable ailleurs dans l'application." },
  // ── Suivi d'opération et sous-éléments d'un appel d'offres ───────────────────
  // Ces ressources n'avaient aucune entrée : un agent ne pouvait ni consigner une demande
  // d'information, ni saisir un temps passé, ni tenir à jour les pièces d'un appel d'offres.
  { key: 'rfis', label: "Demandes d'information (RFI)", basePath: '/api/rfis', create: true, update: true, delete: true, list: true, identityField: 'question', mergeOnUpdate: true,
    knownFields: ['project_id', 'question', 'asked_by', 'asked_date', 'due_date', 'status', 'answer', 'answered_date'],
    required: ['project_id', 'question'],
    enums: { status: ['en_attente', 'repondu'] },
    defaults: { status: 'en_attente', asked_date: '@today' },
    fields: 'project_id*, question*, asked_by (qui pose la question), asked_date (défaut : aujourd\'hui), due_date (réponse attendue le), status (en_attente/repondu), answer, answered_date. Pour répondre à une RFI : update_record avec answer, status repondu et answered_date.' },
  { key: 'avenants_moe', label: 'Avenants MOE', basePath: '/api/avenants_moe', create: true, update: true, delete: true, list: true, identityField: 'title',
    knownFields: ['project_id', 'contrat_moe_id', 'os_number', 'title', 'date', 'description', 'status', 'origine_demande', 'objet', 'date_signature', 'delai_execution', 'montant_devis_presente', 'montant_devis_accepte'],
    required: ['contrat_moe_id', 'title'],
    enums: { status: ['draft', 'submitted', 'approved', 'rejected'] },
    defaults: { status: 'draft', date: '@today' },
    fields: 'contrat_moe_id* (contrat MOE de l\'affaire, search_records sur contrats_moe), title*, project_id, os_number, date, objet, description, origine_demande, status (draft/submitted/approved/rejected), date_signature, delai_execution (jours), montant_devis_presente, montant_devis_accepte (€ HT)' },
  { key: 'gpa_reserves', label: 'Réserves GPA (parfait achèvement)', basePath: '/api/gpa-reserves', create: true, update: true, delete: true, list: true, identityField: 'title', mergeOnUpdate: true,
    knownFields: ['title', 'project_id', 'reception_id', 'batiment', 'local', 'status', 'lots', 'entreprises', 'due_date', 'description'],
    required: ['title', 'project_id'],
    defaults: { status: 'A faire' },
    fields: 'title*, project_id*, reception_id, batiment, local, status (A faire/En cours/Levée/Refusée par l\'entreprise/Quitus Transmis/Levée refusée par le MOE/Pour mémoire), lots, entreprises, due_date, description. Réserves de la garantie de parfait achèvement, distinctes des réserves de réception (resource "reserves").' },
  { key: 'time_entries', label: 'Temps passés', basePath: '/api/time_entries', create: true, update: true, delete: true, list: true, identityField: 'description', mergeOnUpdate: true,
    knownFields: ['entry_date', 'start_time', 'end_time', 'project_id', 'description'],
    required: ['entry_date', 'start_time', 'end_time'],
    fields: "entry_date* (AAAA-MM-JJ), start_time* et end_time* (date-heure locale AAAA-MM-JJTHH:MM:SS, fin après début), project_id, description. Ce sont les temps de la personne connectée, jamais ceux d'un autre membre." },
  { key: 'tender_pieces', label: "Pièces d'un appel d'offres", basePath: '/api/tender-pieces', create: true, update: false, delete: true, list: true, identityField: 'label', listParam: 'tender_id',
    knownFields: ['tender_id', 'section', 'label', 'obligatoire', 'quantity_required', 'status', 'source_hint', 'document_id'],
    required: ['tender_id', 'label'],
    enums: { section: ['candidature', 'offre_technique', 'offre_financiere'], status: ['a_fournir', 'fournie', 'detectee_ia'] },
    defaults: { section: 'candidature', status: 'a_fournir' },
    fields: "tender_id*, label*, section (candidature/offre_technique/offre_financiere), obligatoire (true par défaut), quantity_required, status (a_fournir/fournie), source_hint, document_id. Lecture : search_records avec parent_id = identifiant de l'appel d'offres." },
  { key: 'tender_competitors', label: "Concurrents d'un appel d'offres", basePath: '/api/tender-competitors', create: true, update: false, delete: true, list: true, identityField: 'name', listParam: 'tender_id',
    knownFields: ['tender_id', 'name', 'info', 'risk_level'],
    required: ['tender_id', 'name'],
    enums: { risk_level: ['faible', 'moyen', 'eleve'] },
    defaults: { risk_level: 'moyen' },
    fields: "tender_id*, name*, info, risk_level (faible/moyen/eleve). Lecture : search_records avec parent_id = identifiant de l'appel d'offres." },
  { key: 'tender_partner_solicitations', label: "Sollicitations de partenaires (appel d'offres)", basePath: '/api/tender-partner-solicitations', create: true, update: true, delete: true, list: true, identityField: 'specialty_name', listParam: 'tender_id',
    knownFields: ['tender_id', 'specialty_name', 'contact_id', 'status', 'response_notes'],
    required: ['tender_id', 'specialty_name', 'contact_id'],
    enums: { status: ['a_solliciter', 'sollicite', 'relance', 'accepte', 'decline'] },
    fields: "tender_id*, specialty_name* (spécialité recherchée), contact_id* (fiche contact du partenaire), status (a_solliciter/accepte/decline à la main ; sollicite et relance ne se posent que par l'envoi réel d'un e-mail), response_notes. Lecture : search_records avec parent_id = identifiant de l'appel d'offres." },
  { key: 'tender_activity_notes', label: "Notes d'activité (appel d'offres)", basePath: '/api/tender-activity-notes', create: true, update: false, delete: true, list: true, identityField: 'content', listParam: 'tender_id',
    knownFields: ['tender_id', 'content'],
    required: ['tender_id', 'content'],
    fields: "tender_id*, content*. Journal libre de l'appel d'offres (échange avec l'acheteur, décision de répondre...). Lecture : search_records avec parent_id = identifiant de l'appel d'offres." },
  // Base de données du cabinet (mini-Notion) : notes, fiches techniques, détails constructifs, fabricants.
  // `texte` est du texte brut (un paragraphe par ligne) converti en blocs par le serveur : un agent n'écrit
  // jamais le JSON Tiptap ni les identifiants de colonnes. Le PUT est partiel (pas de mergeOnUpdate) et
  // refuse de réécrire en texte brut une page qui porte des blocs enrichis. DELETE met en corbeille.
  { key: 'kb_pages', label: 'Base de données du cabinet (pages et notes)', basePath: '/api/kb/pages', create: true, update: true, delete: true, list: true, identityField: 'title',
    knownFields: ['title', 'texte', 'tags', 'parent_id', 'project_id', 'icon', 'kind'],
    required: ['title'],
    fieldAliases: { tag: 'tags', etiquettes: 'tags', mots_cles: 'tags', keywords: 'tags', labels: 'tags' },
    enums: { kind: ['page', 'database'] },
    defaults: { kind: 'page' },
    fields: "title*, texte (texte brut de la page : un paragraphe par ligne, sans mise en forme), tags (liste de mots-clés, par exemple [\"Bois\", \"Robotique\"] : vrai champ de la page, à utiliser au lieu d'écrire des mots-clés dans le titre ou le texte ; update_record remplace toute la liste, donc renvoyer aussi les tags à garder, et se fait même sur une page enrichie), parent_id (identifiant de la page parente ou de la base : la page devient une sous-page ou une fiche de cette base), project_id (affaire liée), icon (un emoji), kind (page par défaut, database crée une base vide). Notes, fiches techniques, détails constructifs et fabricants du cabinet : ce ne sont pas des documents joints. Une page qui contient déjà des titres, tableaux ou fichiers ne se réécrit pas en texte brut (refus) : créer une nouvelle page. Supprimer met la page à la corbeille (restaurable)." },
  // Inspirations (page Catalogue et onglet Inspiration d'une affaire). Un agent n'envoie pas de fichier : il donne
  // un lien, et le serveur récupère le visuel de la page. La visibilité entre cabinets et la suppression
  // (définitive, fichier compris) restent à l'écran.
  { key: 'inspirations', label: "Inspirations (images et liens de référence)", basePath: '/api/inspiration-items', create: true, update: true, delete: false, list: true, identityField: 'title',
    listPath: '/api/inspiration-catalogue', listKey: 'items',
    knownFields: ['title', 'source_url', 'caption', 'tags', 'category', 'phase', 'project_id'],
    required: ['source_url'],
    fieldAliases: { url: 'source_url', lien: 'source_url', link: 'source_url', titre: 'title', description: 'caption', legende: 'caption', notes: 'caption', tag: 'tags', etiquettes: 'tags', mots_cles: 'tags', keywords: 'tags' },
    fields: "source_url* (lien http(s) de la page : le serveur en récupère l'image principale quand elle existe), title (sinon celui de la page), caption (légende), tags (liste de mots-clés, par exemple [\"Bois\", \"Pavillon\"] ; update_record remplace toute la liste, donc renvoyer aussi les tags à garder), category (architecture par défaut), phase, project_id (affaire, à la création seulement ; sans affaire, la référence entre au catalogue du cabinet). C'est ICI, et non dans kb_pages, que va un « lien d'inspiration », une image ou une référence visuelle. Si file_url est vide dans saved_record, dire que l'image n'a pas pu être récupérée et que seul le lien est gardé. Rendre une référence publique ou la supprimer se fait à l'écran." },
  // Suivi des stagiaires (Équipe et RH) : un PÉRIMÈTRE plutôt qu'une ressource CRUD. Tout passe par l'outil
  // manage_stagiaires (businessTools.ts, stagiairesTool.ts), qui désigne le contact et le tuteur par leur nom ;
  // create_record et consorts ne s'y appliquent pas. La route reste réservée aux administrateurs, managers et
  // au profil administratif : l'agent n'a jamais plus de droits que la personne qui lui parle.
  { key: 'stagiaires', label: 'Stagiaires (suivi RH)', basePath: '/api/stagiaires', create: false, update: false, delete: false, list: false,
    knownFields: [],
    fields: "lecture et écriture par l'outil manage_stagiaires uniquement (list, get, create, update, remove) : fiche, école, formation, période, tuteur, heures, absences, gratification, notes." },
];

// Périmètre d'écriture par défaut d'un métier, appliqué quand un cabinet
// active un agent depuis un template. Il double la colonne action_scopes du
// template lui-même (renseignée par supabase/migrate_add_agent_autonomy.sql) :
// le template reste la source, cette table n'intervient que s'il arrive vide,
// cas d'une base où la migration de backfill n'a pas encore tourné.
export const AGENT_DEFAULT_ACTION_SCOPES: Record<string, string[]> = {
  // 'kb_pages' (base de données du cabinet) et 'inspirations' sont donnés à tous les métiers : voir
  // supabase/migrate_agent_kb_pages_scope.sql et supabase/migrate_agent_inspirations_scope.sql.
  'secretaire':          ['contacts', 'meetings', 'tasks', 'milestones', 'projects', 'permits', 'tenders', 'phone_calls', 'kb_pages', 'inspirations', 'stagiaires'],
  'charge-projet':       ['projects', 'tasks', 'milestones', 'meetings', 'contacts', 'ordres_de_service', 'visas', 'receptions', 'reserves', 'permits', 'tenders', 'rfis', 'avenants_moe', 'kb_pages', 'inspirations'],
  'pilote-chantier':     ['meetings', 'tasks', 'ordres_de_service', 'visas', 'receptions', 'reserves', 'gpa_reserves', 'rfis', 'marches_entreprises', 'kb_pages', 'inspirations'],
  'economiste':          ['proposals', 'marches_entreprises', 'notes_honoraires', 'articles_type', 'kb_pages', 'inspirations'],
  'comptable':           ['invoices', 'notes_honoraires', 'contrats_moe', 'kb_pages', 'inspirations'],
  'juridique':           ['contrats_moe', 'ordres_de_service', 'tenders', 'kb_pages', 'inspirations'],
  'responsable-hqe':     ['tasks', 'kb_pages', 'inspirations'],
  // Ces quatre métiers n'avaient que 'specifications' (l'ancienne ressource
  // CCTP, retirée du système — voir CLAUDE.md) en défaut : sans elle, aucun
  // périmètre d'écriture par défaut ne leur correspond encore, à régler au
  // cas par cas depuis /agents/:id/edit plutôt que d'improviser un remplaçant.
  'ingenieur-thermique': ['kb_pages', 'inspirations'],
  'ingenieur-structure': ['kb_pages', 'inspirations'],
  'ingenieur-fluides':   ['kb_pages', 'inspirations'],
  'acousticien':         ['kb_pages', 'inspirations'],
  'paysagiste':          ['tasks', 'kb_pages', 'inspirations'],
  'urbaniste':           ['contacts', 'meetings', 'tasks', 'projects', 'kb_pages', 'inspirations'],
};

// Capacités hors CRUD interne. Chacune a sa propre colonne plutôt qu'une
// entrée dans action_scopes : le risque, la surface exposée et la personne
// qui décide de l'activer ne sont pas les mêmes qu'une écriture en base.
export interface AgentCapabilities {
  actionScopes: string[];
  /** fetch_url — récupération d'une page web publique. */
  webFetch: boolean;
  /** Lecture de la messagerie connectée (Gmail, Outlook ou IMAP). */
  mailRead: boolean;
  /** Envoi de mail. Palier distinct de la lecture, jamais implicite. */
  mailSend: boolean;
  /** read_email_attachment — ouvrir et extraire le contenu d'une pièce
   *  jointe d'un email déjà lu. Palier distinct de la lecture, comme
   *  mailSend/docsWrite : ouvrir une pièce jointe télécharge des octets
   *  externes et peut déclencher un OCR, plus coûteux qu'une lecture de
   *  corps de message, et mérite d'être activé sciemment. */
  mailAttachments: boolean;
  /** Modules cartographiques : adresse, cadastre, PLU, risques, monuments. */
  geo: boolean;
  /** Lecture du CCTP et du DPGF d'un projet. */
  docsRead: boolean;
  /** write_dpgf_article — créer ou modifier un article du CCTP/DPGF d'un
   *  projet (texte technique et/ou ligne chiffrée). Palier distinct de la
   *  lecture, jamais implicite : mêmes principes que mailSend/mailRead.
   *  Sans elle, un agent n'a AUCUN moyen d'écrire un CCTP ou un DPGF —
   *  AGENT_RESOURCES n'a plus de ressource 'specifications' vers laquelle
   *  se replier depuis son retrait du système (voir CLAUDE.md). */
  docsWrite: boolean;
  /** consulter_agent — interroger un collègue (autre agent actif du cabinet)
   *  et recevoir sa réponse dans le même tour. Un seul niveau : un agent
   *  consulté ne peut pas lui-même en consulter un autre (voir routes.ts,
   *  en-tête X-Agent-Delegation). */
  delegate: boolean;
  /** publier_flux_activite — poster dans Notifications & Flux d'activité en
   *  mentionnant une personne du cabinet, pour la prévenir sans passer par
   *  la conversation privée entre l'utilisateur et l'agent. */
  notifyUsers: boolean;
  /** Recherche web en temps réel, via le tool natif du fournisseur IA actif
   *  (google_search chez Gemini, web_search chez Claude) — jamais une de nos
   *  propres déclarations de fonction, donc jamais une entrée de
   *  buildAgentTools()/executeAgentAction() comme les autres capacités
   *  ci-dessus. Reflète uniquement la colonne : si le cabinet fait tourner
   *  ses agents sur Mistral, qui ne l'expose pas hors de son API
   *  Conversations, routes.ts n'active le tool que quand
   *  LlmProvider.supportsWebSearch est vrai — voir mistral.ts. */
  webSearch: boolean;
  /** Bibliothèque de connaissances propre à cet agent (documents.resource_type
   *  = 'agents', voir migrate_agent_knowledge.sql) : réglementation, DTU,
   *  notices déposées par l'architecte via ResourceAttachments sur la fiche
   *  agent. Contrairement aux documents joints à un message, ces documents
   *  sont auto-injectés à chaque tour, comme firm_knowledge — pas de tool à
   *  appeler, pas de condition de context_scopes (voir buildAgentContext). */
  knowledge: boolean;
  /** suggerer_amelioration — l'agent peut proposer une correction à retenir,
   *  signaler une capacité qui lui manque, ou rédiger une note pour sa propre
   *  bibliothèque de connaissances. Toujours une PROPOSITION en attente
   *  (agent_learning_suggestions, statut 'pending') : rien ne s'applique tout
   *  seul, l'architecte valide depuis /agents/learning. Off par défaut et
   *  jamais héritée d'un template, comme knowledge_enabled. */
  learning: boolean;
}

export function capabilitiesFromAgent(agent: {
  action_scopes?: string[] | null;
  web_fetch_enabled?: boolean | null;
  mail_enabled?: boolean | null;
  mail_send_enabled?: boolean | null;
  mail_attachments_enabled?: boolean | null;
  geo_enabled?: boolean | null;
  docs_read_enabled?: boolean | null;
  docs_write_enabled?: boolean | null;
  delegate_enabled?: boolean | null;
  notify_users_enabled?: boolean | null;
  web_search_enabled?: boolean | null;
  knowledge_enabled?: boolean | null;
  learning_enabled?: boolean | null;
}): AgentCapabilities {
  return {
    actionScopes: agent.action_scopes || [],
    webFetch: !!agent.web_fetch_enabled,
    mailRead: !!agent.mail_enabled,
    // L'envoi suppose la lecture : un agent qui ne voit pas la boîte n'a
    // aucun contexte pour écrire à quelqu'un en son nom.
    mailSend: !!agent.mail_enabled && !!agent.mail_send_enabled,
    // Même invariant que mailSend : ouvrir une pièce jointe sans pouvoir lire
    // la messagerie n'a pas de sens (elle vient toujours d'un message déjà lu).
    mailAttachments: !!agent.mail_enabled && !!agent.mail_attachments_enabled,
    geo: !!agent.geo_enabled,
    docsRead: !!agent.docs_read_enabled,
    // Même invariant que mailSend : écrire sans lire n'a pas de sens (un
    // agent ne peut pas ajouter un article cohérent à un document qu'il ne
    // consulte pas) et le serveur le refuserait de toute façon (PUT
    // /api/agents/:id applique le même ET).
    docsWrite: !!agent.docs_read_enabled && !!agent.docs_write_enabled,
    delegate: !!agent.delegate_enabled,
    notifyUsers: !!agent.notify_users_enabled,
    webSearch: !!agent.web_search_enabled,
    knowledge: !!agent.knowledge_enabled,
    learning: !!agent.learning_enabled,
  };
}

export interface Agent {
  id: string;
  tenant_id: string | null;
  slug: string;
  name: string;
  role_title: string;
  avatar_initials: string;
  avatar_color: string;
  tone?: string;
  directives?: string;
  system_prompt_override?: string;
  context_scopes: AgentContextScope[];
  action_scopes: AgentActionScope[];
  web_fetch_enabled: boolean;
  mail_enabled: boolean;
  mail_send_enabled: boolean;
  mail_attachments_enabled: boolean;
  geo_enabled: boolean;
  docs_read_enabled: boolean;
  docs_write_enabled: boolean;
  delegate_enabled: boolean;
  notify_users_enabled: boolean;
  web_search_enabled: boolean;
  knowledge_enabled: boolean;
  learning_enabled: boolean;
  is_active: boolean;
  is_system_template: boolean;
  created_at: string;
}

export interface AgentConversation {
  id: string;
  tenant_id: string;
  agent_id: string;
  user_id: string;
  title?: string;
  created_at: string;
  updated_at: string;
}

export interface AgentMessage {
  id: string;
  conversation_id: string;
  tenant_id: string;
  role: 'user' | 'assistant';
  content: string;
  artifact?: AgentArtifact;
  created_at: string;
}

export interface AgentArtifact {
  type: 'excel' | 'docx' | 'csv' | 'pdf';
  filename: string;
  data: string; // base64
  mimeType: string;
}

export interface AgentTokenUsage {
  id: string;
  tenant_id: string;
  agent_id: string;
  user_id: string;
  conversation_id: string;
  tokens_used: number;
  cost_eur_cents?: number;
  created_at: string;
}

export interface AgentChatResponse {
  reply: string;
  /** Discussion où l'échange a été rangé, et identifiants des deux messages enregistrés. */
  conversation_id?: string;
  user_message_id?: string;
  assistant_message_id?: string;
  tokens_used: number;
  remaining_balance: number;
  artifact?: AgentArtifact;
  /** Les collègues consultés pendant ce tour (consulter_agent), dans l'ordre
   *  où la consultation a eu lieu. Le client s'en sert pour ouvrir la
   *  conversation du collègue et montrer sa réponse, déjà enregistrée dans
   *  sa propre conversation avec l'utilisateur. */
  consulted?: { id: string; name: string }[];
}

// Internal server-side types
export interface AgentRow {
  id: string;
  tenant_id: string | null;
  slug: string;
  name: string;
  role_title: string;
  avatar_initials: string;
  avatar_color: string;
  tone?: string;
  directives?: string;
  system_prompt_override?: string;
  context_scopes: string[];
  action_scopes: string[];
  web_fetch_enabled: boolean;
  mail_enabled: boolean;
  mail_send_enabled: boolean;
  mail_attachments_enabled: boolean;
  geo_enabled: boolean;
  docs_read_enabled: boolean;
  docs_write_enabled: boolean;
  delegate_enabled: boolean;
  notify_users_enabled: boolean;
  web_search_enabled: boolean;
  knowledge_enabled: boolean;
  learning_enabled: boolean;
  is_active: boolean;
  is_system_template: boolean;
}

export interface AgentContext {
  tenantName: string;
  currentDate: string;
  currentUserName: string;
  projects: { id: string; name: string; status: string; client: string; start_date: string; end_date: string }[];
  contacts: { id: string; first_name: string; last_name: string; company_name: string; email: string }[];
  upcomingMeetings: { id: string; title: string; date: string; project_id: string }[];
  recentDocuments: { id: string; name: string; project_id: string; phase: string; uploaded_at: string; file_url: string }[];
  tasks: { id: string; title: string; status: string; due_date: string; project_id: string }[];
  documentContents: { id: string; name: string; content: string }[];
  /**
   * Pièces jointes photographiées ou scannées, transmises au modèle comme
   * de vraies images (vision native) plutôt que comme du texte reconstitué
   * par OCR — voir buildAgentContext() dans context.ts. Une photo n'est pas
   * un document scanné à plat : Tesseract (OCR) y produit un texte
   * incohérent qu'un modèle laissé libre "corrige" en une donnée plausible
   * mais fausse, jamais confrontée aux pixels réels. Vide quand le
   * fournisseur actif ne sait pas lire d'image (LlmProvider.supportsVision) ;
   * ces pièces retombent alors sur l'OCR classique dans documentContents.
   */
  documentImages: { id: string; name: string; mimeType: string; data: Buffer }[];
  /**
   * Les autres agents actifs du cabinet (jamais l'agent lui-même), avec ce
   * qu'ils sont autorisés à écrire — pour qu'un agent sache vers qui
   * rediriger une demande qui n'est pas de son ressort au lieu de
   * l'improviser avec le mauvais outil (voir l'incident du 7 septembre 2026 :
   * un agent avait créé des CCTP vides pour une demande de bibliothèque
   * d'ouvrages, faute de savoir qu'un collègue avait le bon outil).
   * Toujours peuplé, sans condition de context_scopes : connaître les
   * collègues du cabinet n'expose aucune donnée métier.
   */
  colleagues: { id: string; name: string; roleTitle: string; resourceLabels: string[] }[];
  /**
   * Les personnes du cabinet (profils utilisateurs), pour qu'un agent
   * mentionne la bonne personne dans le flux d'activité (publier_flux_activite)
   * au lieu d'inventer un nom : la mention n'y fonctionne que sur une
   * correspondance exacte avec `profiles.name` (voir activityFeed.ts). Comme
   * `colleagues`, toujours peuplé : ce sont des noms, pas une donnée métier.
   */
  teamMembers: { id: string; name: string }[];
  /**
   * Affaire ouverte à l'écran quand le message part (voir routes.ts,
   * `active_project_id`). Vérifiée dans le cabinet avant d'arriver ici ; absente
   * hors d'une fiche affaire.
   */
  activeProject?: { id: string; name: string; code?: string; address?: string };
  firmKnowledge: {
    phaseBenchmarks: { phase: string; avgDurationDays: number; sampleSize: number }[];
    priceCatalog: { designation: string; unite: string; prix_unitaire: number; categorie: string | null }[];
    projectCostHistory: { designation: string; unite: string; avgPrixUnitaireHt: number; occurrences: number }[];
    cctpExcerpts: { title: string; excerpt: string }[];
  };
  /**
   * Bibliothèque de connaissances propre à cet agent (réglementation, DTU,
   * notices déposées via ResourceAttachments sur documents.resource_type =
   * 'agents') — voir capabilities.knowledge et migrate_agent_knowledge.sql.
   * Auto-injecté à chaque tour comme firmKnowledge, jamais via un tool.
   */
  knowledgeDocuments: { title: string; excerpt: string }[];
  /**
   * Corrections et notes APPROUVÉES par l'architecte (agent_learning_suggestions,
   * statut 'approved', kind 'correction'/'knowledge_note') — la mémoire
   * d'apprentissage de cet agent. Comme knowledgeDocuments : auto-injectée à
   * chaque tour, jamais via un tool, jamais tant qu'une proposition reste
   * 'pending'. Voir capabilities.learning et migrate_agent_learning.sql.
   */
  learningNotes: { kind: 'correction' | 'knowledge_note'; title: string; content: string }[];
}
