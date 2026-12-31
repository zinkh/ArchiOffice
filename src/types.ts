import type { TaskSourceRef, TaskSourceType } from './lib/taskSync';
import type { CroquisScene } from './types/croquis';

export type DocumentPhase = 'ESQ' | 'APS' | 'APD' | 'PC' | 'PRO' | 'DCE' | 'ACT' | 'VISA' | 'DET' | 'AOR' | 'Général';

export interface ProjectPhaseHistoryEntry {
  id: string;
  project_id: string;
  phase: DocumentPhase;
  entered_at: string;
  exited_at: string | null;
}

export interface Document {
  id: string;
  project_id: string;
  name: string;
  category: 'Architectural Drawing' | 'Contract' | 'Report' | 'Other' | 'Template';
  phase?: DocumentPhase;
  version: number;
  file_url: string;
  /** Où vit le fichier. Dérivé de file_url, jamais la source de vérité de la
   *  résolution — voir server/externalStorage/externalRef.ts. Absent sur une
   *  ligne écrite avant l'arrivée du stockage externe : vaut alors 'supabase'. */
  storage_backend?: 'supabase' | 'external';
  uploaded_by: string; // TeamMember ID
  uploaded_at: string;
  description?: string;
  indice?: string;           // 'A', 'B', 'C'...
  doc_statut?: 'en_cours' | 'approuve' | 'perime';
  emetteur?: string;
  approbateur?: string;
  date_approbation?: string;
  doc_type?: string;
  contact_id?: string;
  contact_name?: string;
  validation_status?: 'pending' | 'approved' | 'rejected' | 'commented';
  validation_comments?: string;
  /** Dossier libre sous la phase (GED), supabase/migrate_document_folders.sql. Absent ou nul : à la racine de la phase. */
  folder_id?: string | null;
}

export interface DocumentVersion {
  id: string;
  document_id: string;
  version: number;
  file_url: string;
  uploaded_by: string;
  uploaded_at: string;
  description?: string;
}

export interface DocumentDiffusion {
  id: string;
  document_id: string;
  contact_name: string;
  contact_email?: string;
  sent_at: string;
  acknowledged_at?: string;
  notes?: string;
}

export type TemplateOperationType = 'neuf' | 'rehabilitation' | 'extension' | 'maison_individuelle' | 'permis_seul' | 'autre';
export type TemplateMarcheType = 'prive' | 'public';

export interface TemplateLot { lot_number: string; lot_title: string; /** Absent : déduit du titre (isolation, chauffage). */ rge_required?: boolean }
/** Délais relatifs à la date de démarrage de l'affaire (jours calendaires). */
export interface TemplateMilestone { title: string; due_date_offset_days: number }
export interface TemplateTask {
  title: string;
  description?: string;
  start_offset_days: number;
  duration_days: number;
  priority?: 'low' | 'normal' | 'high' | 'urgent';
}

export interface ProjectTemplate {
  id: string;
  name: string;
  description: string;
  operation_type?: TemplateOperationType;
  marche_type?: TemplateMarcheType;
  // Valeurs par défaut
  default_status: 'Planning' | 'In Progress' | 'Completed' | 'On Hold';
  default_budget: number;
  default_description: string;
  // Structure créée avec l'affaire (jsonb côté base)
  default_lots?: TemplateLot[];
  default_milestones?: TemplateMilestone[];
  default_tasks?: TemplateTask[];
  /**
   * Répartition des missions MOE (même forme que `ContratMOE.missions_list`,
   * donc reprise telle quelle par un contrat ; convertie en répartition
   * d'honoraires pour une proposition, voir `feeDistributionFromTemplate`).
   */
  default_missions?: ContratMOEMission[];
  /** Modèle issu du catalogue de démarrage (clé stable), sinon absent. */
  catalog_key?: string | null;
}

/** Entrée du catalogue de démarrage, proposée tant qu'elle n'a pas été installée. */
export interface ProjectTemplateCatalogEntry extends Omit<ProjectTemplate, 'id'> {
  catalog_key: string;
  installed?: boolean;
}

export interface DocumentTemplateVariable {
  key: string;
  label: string;
  type: 'text' | 'textarea' | 'date' | 'number';
  required?: boolean;
  default_value?: string;
}

export interface DocumentTemplate {
  id: string;
  name: string;
  category: 'Contrat MOE' | 'CCTP' | 'DPGF' | 'BPU' | 'DQE' | 'Candidature' | 'Courrier' | 'OS' | 'Autre';
  description?: string;
  content: string;
  variables: DocumentTemplateVariable[];
  is_seeded: boolean;
  editable: boolean;
  is_default: boolean;
  source_template_id?: string | null;
  created_at: string;
}

export type EmailTemplateKind = 'invoice' | 'tender_solicitation' | 'tender_relance';

export interface EmailTemplate {
  id: string;
  kind: EmailTemplateKind;
  subject: string;
  body: string;
  updated_at?: string;
}

export interface TimeEntry {
  id: string;
  user_id: string;
  project_id?: string | null;
  entry_date: string;
  start_time: string;
  end_time?: string | null;
  description?: string;
  source: 'clock' | 'manual';
  /** Phase de mission sur laquelle le temps est imputé (ESQ, APS...). */
  phase?: DocumentPhase | null;
  /** Temps facturable ; absent vaut facturable. */
  billable?: boolean;
}

export interface TimeWeeklySummary {
  total_hours: number;
  by_project: { project_id: string | null; hours: number }[];
  by_day: { date: string; hours: number }[];
}

export interface TimeTeamSummaryEntry {
  user_id: string;
  name: string;
  total_hours: number;
}

export interface TimeAdminMatrix {
  employees: { id: string; name: string }[];
  projects: { id: string; name: string }[];
  cells: { user_id: string; project_id: string | null; hours: number }[];
}

export interface TeamScheduleEmployee {
  id: string;
  name: string;
  job_title?: string;
  department?: string;
}

export interface TeamSchedule {
  employees: TeamScheduleEmployee[];
  entries: TimeEntry[];
  leaves: LeaveRequest[];
  projects: { id: string; name: string }[];
}

export interface TimeMonthlySummaryEntry {
  user_id: string;
  name: string;
  total_hours: number;
}

export type LeaveType = 'conges_payes' | 'rtt' | 'maladie' | 'sans_solde' | 'exceptionnel';
export type LeaveStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';
export type LeaveExceptionnelMotif =
  | 'naissance' | 'mariage_salarie' | 'mariage_enfant' | 'journee_citoyen'
  | 'paternite' | 'deces_conjoint_enfant' | 'deces_parent' | 'deces_autre_famille';

export interface LeaveRequest {
  id: string;
  user_id: string;
  leave_type: LeaveType;
  motif?: LeaveExceptionnelMotif | string;
  start_date: string;
  end_date: string;
  business_days: number;
  reason?: string;
  status: LeaveStatus;
  decided_by?: string;
  decided_at?: string;
  decision_note?: string;
  created_at: string;
}

export interface LeaveBalance {
  user_id: string;
  year: number;
  leave_type: 'conges_payes' | 'rtt';
  allocated_days: number;
  used_days: number;
  remaining_days: number;
}

export interface LeaveBalanceAllEntry {
  user_id: string;
  name: string;
  year: number;
  balances: { leave_type: 'conges_payes' | 'rtt'; allocated_days: number; used_days: number; remaining_days: number }[];
}

export type { TaskStatus, TaskPriority, TaskAssigneeKind } from './schemas/task.schema';
import type { TaskStatus, TaskPriority, TaskAssigneeKind } from './schemas/task.schema';

export interface Task {
  id: string;
  // Nullable en base : une tâche interne au cabinet, ou créée par un agent
  // sans rattachement, n'a pas de projet.
  project_id: string | null;
  title: string;
  description?: string | null;
  start_date: string;
  end_date: string;
  due_date?: string | null;
  progress: number; // 0-100
  // Colonne TEXT en base (JSON sérialisé) — GET /api/tasks la normalise en
  // tableau avant de la rendre, voir server/routes/tasks.ts.
  dependencies: string[]; // Array of task IDs
  status?: TaskStatus;
  priority?: TaskPriority;
  assignee_id?: string | null;
  created_at?: string;
  created_by?: string | null;
  /** Tâche née du chantier (supabase/migrate_tasks_sources.sql, src/lib/taskSync.ts). NULL : saisie à la main. */
  source_type?: TaskSourceType | null;
  source_key?: string | null;
  source_ref?: TaskSourceRef | null;
  /** Réunion où la tâche a été décidée (supabase/migrate_meeting_notes_tasks.sql). */
  meeting_id?: string | null;
  /** Membre de l'équipe (assignee_id), entreprise ou cotraitant (assignee_contact_id). */
  assignee_kind?: TaskAssigneeKind | null;
  assignee_contact_id?: string | null;
  /** Nom de l'entreprise ou du cotraitant, figé à l'attribution. */
  assignee_label?: string | null;
  // `completed` a été retiré : la colonne n'a jamais existé en base et le
  // serveur la jetait à chaque écriture. Utiliser `status === 'done'`.
}

/** Un appel téléphonique saisi au cabinet (table `phone_calls`, server/routes/phoneCalls.ts). */
export interface PhoneCall {
  id: string;
  direction: 'entrant' | 'sortant';
  /** Date et heure ISO de l'appel. */
  called_at: string;
  duration_minutes?: number | null;
  caller_name?: string | null;
  caller_company?: string | null;
  caller_phone?: string | null;
  caller_email?: string | null;
  contact_id?: string | null;
  project_id?: string | null;
  subject: string;
  notes?: string | null;
  assignee_id?: string | null;
  status: 'a_traiter' | 'en_cours' | 'traite';
  priority: TaskPriority;
  /** Date de rappel souhaitée, YYYY-MM-DD. */
  callback_due?: string | null;
  /** Tâche de suivi créée depuis l'appel. */
  task_id?: string | null;
  created_by?: string | null;
  created_at?: string;
  updated_at?: string;
  /** Posé côté client tant que la saisie n'a pas atteint le serveur (voir src/lib/offlineQueue.ts). */
  pendingSync?: boolean;
}

/** Un courrier postal du registre (table `courriers`, server/routes/courriers.ts). Dates en YYYY-MM-DD. */
export interface Courrier {
  id: string;
  sens: 'entrant' | 'sortant';
  annee: number;
  numero: number;
  date_courrier: string;
  objet: string;
  notes?: string | null;
  correspondant_nom?: string | null;
  correspondant_societe?: string | null;
  contact_id?: string | null;
  project_id?: string | null;
  responsable_id?: string | null;
  statut: 'a_traiter' | 'en_cours' | 'traite';
  reponse_avant?: string | null;
  mode_envoi: 'simple' | 'suivi' | 'recommande_ar' | 'main_propre' | 'autre';
  numero_suivi?: string | null;
  affranchissement?: number | null;
  date_depot?: string | null;
  date_presentation?: string | null;
  issue?: 'distribue' | 'refuse' | 'non_reclame' | null;
  date_issue?: string | null;
  /** Retour de l'avis de réception, ou signature de la décharge. */
  date_ar?: string | null;
  rappel_ar_at?: string | null;
  task_id?: string | null;
  created_by?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface ProjectCotraitant {
  id: string;
  project_id: string;
  specialty: string;
  contact_id?: string;
  contact_name?: string;
}

export interface ProjectStakeholder {
  id: string;
  project_id: string;
  name: string;
  role: string;
  contact_id?: string;
}

export interface ProjectLot {
  id: string;
  project_id: string;
  lot_number: string;
  lot_title: string;
  contact_id?: string;
  contact_name?: string;
  /** Le lot exige une entreprise RGE (alerte si sa qualification manque ou expire). */
  rge_required?: boolean;
  market_number?: string;
  base_amount?: number;
  options_amount?: number;
  amendments_amount?: number;
}

export interface Project {
  id: string;
  name: string;
  client: string;
  client_id?: string;
  /** Archivage (supabase/migrate_project_archive.sql) : absent ou nul = affaire active. */
  archived_at?: string | null;
  retention_until?: string | null;
  archive_reason?: string | null;
  status: 'Planning' | 'In Progress' | 'Completed' | 'On Hold';
  budget: number;
  category?: string;
  start_date: string;
  end_date: string;
  description: string;
  image_url?: string;
  project_code?: string;
  address?: string;
  // Factur-X / EN 16931 fields
  client_siret?: string;
  client_vat_number?: string;
  client_email?: string;
  is_public_client?: boolean;
  /** Modèle de projet à appliquer à la création (lots, jalons, tâches types). Jamais relu. */
  template_id?: string;
  is_complete_mission?: boolean;
  is_chantier?: boolean;
  /** Précharge ce projet en lecture seule dans le cache hors-ligne (voir src/lib/offlinePrefetch.ts). */
  offline_enabled?: boolean;
  etudes_notes?: string;
  chantier_notes?: string;
  /** Registre bâtiments/phases du chantier (route dédiée, jamais enregistré avec la fiche). */
  chantier_decoupage?: import('./lib/chantierDecoupage').DecoupageChantier | null;
  surface?: number;
  construction_cost?: number;
  remuneration?: number;
  progression?: number;
  project_manager?: string;
  cotraitants?: string;
  cotraitants_list?: ProjectCotraitant[];
  stakeholders_list?: ProjectStakeholder[];
  lots_list?: ProjectLot[];
  categories_list?: ProjectCategory[];
  external_intervenants?: string;
  entreprises?: string;
  /** Dernière ouverture de la fiche par la personne connectée (GET /api/projects) — classement « ouverts récemment ». */
  last_opened_at?: string | null;

  // Fields from Proposal
  reference?: string;
  projet_detail?: string;
  is_entreprise?: boolean;
  nom_societe?: string;
  rcs?: string;
  representant?: string;
  qualite?: string;
  adresse_client?: string;
  cp_client?: string;
  ville_client?: string;
  telephone?: string;
  portable?: string;
  email_client?: string;
  adresse_terrain?: string;
  cp_ville_terrain?: string;
  ban_id_terrain?: string;
  city_code_terrain?: string;
  ref_cadastrale?: string;
  zone_plu?: string;
  surface_parcelle?: string;
  nom_etablissement?: string;
  avant_trav?: string;
  apres_trav?: string;
  type_et_cat?: string;
  /** Saisies du calcul d'effectif ERP (voir `ErpCalcul`). */
  erp_calcul?: ErpCalcul | null;
  type_projet?: string;
  categorie_projet?: string;
  surface_plancher?: string;
  surface_plancher_ext?: string;
  surface_erp?: string;
  surface_ert?: string;
  effectif_public?: string;
  effectif_personnel?: string;
  ind?: string;
  date_modification?: string; // obsolète : plus saisi
  site_postcode?: string;
  site_city?: string;
  // MAF fields
  doc_date?: string;
  date_fin_reelle?: string;
  date_depot_pc?: string;
  num_permis_construire?: string;
  sismicite?: string;
  retrait_argiles?: string;
  bet_structure?: boolean;
  etude_sol?: boolean;
  mission_bim?: boolean;
  type_moa?: string;
  nature_travaux_maf?: string;
  maf_intercalaire?: MafIntercalaire;
  taux_mission?: number;
  part_interet?: number;
  /** Proposition dont l'affaire est issue (archivée à la conversion) : honoraires, planning, faisabilité et pièces y restent lisibles. */
  source_proposal_id?: string | null;
  operation_nature?: string | null;
  surface_existante?: string | null;
  surface_rehabilitee?: string | null;
  is_erp?: boolean | null;
  parcelles_selection?: string | null;
  illustrations?: string | null;

  // Context fields used by the ProjectDetail overview
  secteur_abf?: string;
  programme?: string;
}

// Un ordre de service s'adresse toujours à une entreprise sur un marché de
// travaux (marche_id -> marches_entreprises) — jamais au contrat MOE de
// l'agence elle-même : voir AvenantMoe pour ça, et
// supabase/migrate_avenants_moe.sql pour l'historique de la séparation.
export interface OrdreDeService {
  id: string;
  project_id: string;
  /** Requis à la création (server/routes/ordresDeService.ts) ; nullable en base pour ne pas casser une lecture. */
  marche_id?: string | null;
  /** Marchés visés quand l'OS s'adresse à plusieurs entreprises (marche_id est le premier). */
  marche_ids?: string[];
  /** Numéro dans la suite de chaque entreprise visée (os_number en est le résumé). */
  numeros_entreprises?: Array<{ marche_id: string; cle: string; entreprise: string; numero: number }>;
  os_number: string;
  march_number?: string;
  title: string;
  date: string;
  description?: string;
  lot?: string;
  status: 'draft' | 'submitted' | 'approved' | 'rejected';
  type?: 'travaux';
  maitrise_oeuvre_adresse?: string;
  entreprise?: string;
  origine_demande?: 'maitrise_ouvrage' | 'maitrise_oeuvre' | 'aleas' | 'autres';
  montant_marche_ht?: number;
  objet?: string;
  date_fourniture?: string;
  article_ccap?: string;
  incidences_delais_type?: 'non' | 'oui';
  incidences_delais_details?: string;
  incidences_couts_type?: 'non' | 'oui';
  montant_devis_presente?: number;
  montant_devis_accepte?: number;
  date_signature?: string;
  date_emission?: string;
  date_ar?: string;
  date_execution?: string;
  emetteur_os?: string;
  destinataire_os?: string;
  notes_ar?: string;
  delai_execution?: number;
  delai_unit?: string;
}

// Avenant au contrat de maîtrise d'œuvre de l'agence (contrats_moe) — même
// forme qu'un OrdreDeService pour les champs communs (numérotation, statut,
// délais, montants), mais rattaché au contrat MOE et jamais à un marché de
// travaux ni à une entreprise.
export interface AvenantMoe {
  id: string;
  tenant_id?: string;
  contrat_moe_id: string;
  project_id?: string;
  os_number: string;
  title: string;
  date: string;
  description?: string;
  status: 'draft' | 'submitted' | 'approved' | 'rejected';
  origine_demande?: 'maitrise_ouvrage' | 'maitrise_oeuvre' | 'aleas' | 'autres';
  objet?: string;
  date_signature?: string;
  incidences_delais_type?: 'non' | 'oui';
  incidences_delais_details?: string;
  delai_execution?: number;
  montant_devis_presente?: number;
  montant_devis_accepte?: number;
}

export interface Visa {
  id: string;
  project_id: string;
  title: string;
  date: string;
  status: 'pending' | 'approved' | 'rejected' | 'commented';
  comments?: string;
  document_url?: string;
  lot_id?: string;
}

export interface Reception {
  id: string;
  project_id: string;
  date: string;
  type: 'provisoire' | 'definitive';
  has_reserves: boolean;
  reserves_count?: number;
  document_url?: string;
  reference_pv?: string;
  lieu?: string;
  signataires?: string; // JSON [{nom, role}]
  observations?: string;
  date_limite_levee?: string;
  pv_valide?: boolean;
  /** PV d'OPR par lot (src/lib/oprPv.ts) : absent pour un PV générique de l'affaire. */
  regime?: 'prive' | 'public' | null;
  marche_id?: string | null;
  lot_id?: string | null;
  ccag_version?: '2009' | '2021' | null;
  date_avis_achevement?: string | null;
  date_achevement_annoncee?: string | null;
  date_opr?: string | null;
  presences?: unknown;
  constats?: unknown;
  proposition?: unknown;
  decision?: unknown;
  levee?: unknown;
  carence?: unknown;
  delais?: unknown;
}

export interface ReservePhoto {
  id: string;
  reserve_id: string;
  reserve_kind: 'opr' | 'gpa';
  file_url: string;
  /** Miniature d'affichage générée par le serveur (480 px). Absente des photos antérieures : on affiche alors `file_url`. */
  thumb_url?: string | null;
  caption?: string | null;
  uploaded_at: string;
  /** Posé côté client tant que l'envoi n'a pas atteint le serveur (voir src/lib/offlineQueue.ts). */
  pendingSync?: boolean;
  /** Aperçu local (`URL.createObjectURL`) affiché à la place du fichier tant que `pendingSync` est vrai. */
  localPreviewUrl?: string;
  /** Raison du refus quand le serveur a rejeté la photo en attente (elle reste sur l'appareil, visible). */
  syncError?: string;
}

export interface Reserve {
  id: string;
  project_id: string;
  reception_id?: string;
  title: string;
  batiment: string;
  local: string;
  status: 'A faire' | 'En cours' | 'Levée' | 'Refusée par l\'entreprise' | 'Quitus Transmis' | 'Levée refusée par le MOE' | 'Pour mémoire';
  lots: string; // JSON stringified array
  entreprises: string; // JSON stringified array
  created_at: string;
  due_date: string;
  plan_id?: string;
  x?: number;
  y?: number;
  number?: number;
  /** Commentaire libre : l'état constaté, ce qui reste à faire. */
  description?: string | null;
  /** Suivi : réponse de l'entreprise ou remarque de la maîtrise d'œuvre (levée jugée insatisfaisante, reprise attendue...). */
  reponse?: string | null;
  /** Photos prises sur le chantier — servies par GET /api/reserves(-gpa) avec la liste. */
  photos?: ReservePhoto[];
  /** Posé côté client tant que la création n'a pas atteint le serveur (voir src/lib/offlineQueue.ts). */
  pendingSync?: boolean;
}

export interface Permit {
  id: string;
  tenant_id?: string;
  project_id: string;
  type: 'PC' | 'DP' | 'AT';
  reference?: string;
  submission_date?: string;
  decision_date?: string;
  status: 'en_instruction' | 'accorde' | 'refuse' | 'recours';
  notes?: string;
  created_at?: string;
  // Mentions du panneau d'affichage (supabase/migrate_panneaux.sql).
  nature_projet?: string | null;
  superficie_terrain_m2?: number | null;
  surface_plancher_m2?: number | null;
  nombre_logements?: number | null;
  hauteur_m?: number | null;
  mairie_nom?: string | null;
  mairie_adresse?: string | null;
  numero_decision?: string | null;
}

export interface Rfi {
  id: string;
  tenant_id?: string;
  project_id: string;
  question: string;
  asked_by?: string;
  asked_date?: string;
  due_date?: string;
  status: 'en_attente' | 'repondu';
  answer?: string;
  answered_date?: string;
  created_at?: string;
}

export interface GpaReserve {
  id: string;
  project_id: string;
  reception_id?: string;
  title: string;
  batiment: string;
  local: string;
  status: 'A faire' | 'En cours' | 'Levée' | 'Refusée par l\'entreprise' | 'Quitus Transmis' | 'Levée refusée par le MOE' | 'Pour mémoire';
  lots: string; // JSON stringified array
  entreprises: string; // JSON stringified array
  created_at: string;
  due_date: string;
  plan_id?: string;
  x?: number;
  y?: number;
  number?: number;
  /** Commentaire libre : l'état constaté, ce qui reste à faire. */
  description?: string | null;
  /** Suivi : réponse de l'entreprise ou remarque de la maîtrise d'œuvre (levée jugée insatisfaisante, reprise attendue...). */
  reponse?: string | null;
  /** Photos prises sur le chantier — servies par GET /api/reserves(-gpa) avec la liste. */
  photos?: ReservePhoto[];
  /** Posé côté client tant que la création n'a pas atteint le serveur (voir src/lib/offlineQueue.ts). */
  pendingSync?: boolean;
}

export interface Plan {
  id: string;
  project_id: string;
  name: string;
  file_url: string;
  uploaded_at: string;
  index: string;
  version: number;
  parent_id?: string;
  category?: 'PRO' | 'AOR';
  /** Rang choisi par glisser-déposer ; absent tant que le plan n'a jamais été rangé. */
  sort_order?: number | null;
}

export type InspirationPhase = 'ESQ' | 'APS' | 'APD' | 'PC' | 'PRO' | 'DCE';

export interface InspirationBoard {
  id: string;
  project_id: string;
  title: string;
  description?: string | null;
  phase: InspirationPhase;
  format: 'A4P' | 'A4L' | 'A3P' | 'A3L' | '16:9' | 'FREE';
  layout: 'grid' | 'mosaic' | 'materials';
  created_at?: string;
  updated_at?: string;
  pendingSync?: boolean;
}

export interface InspirationItem {
  id: string;
  /** Vide pour une référence du catalogue du cabinet ajoutée sans affaire. */
  project_id: string | null;
  title?: string | null;
  caption?: string | null;
  phase: InspirationPhase;
  category: string;
  file_url?: string | null;
  source_url?: string | null;
  storage_backend?: 'supabase' | 'external' | null;
  /** Première référence dont celle-ci est une copie, reprise dans une autre affaire. */
  origin_item_id?: string | null;
  /** Absents tant que la base n'est pas migrée. */
  tags?: string[];
  /** Publique : visible par les utilisateurs de tous les cabinets. Absente tant que la base n'est pas migrée. */
  visibility?: 'private' | 'public';
  /** Référence publique d'un autre cabinet : lecture seule, à reprendre dans une affaire. */
  shared?: boolean;
  created_at?: string;
  updated_at?: string;
  pendingSync?: boolean;
  local_preview_url?: string;
}

export interface InspirationBoardItem {
  id: string;
  project_id: string;
  board_id: string;
  item_id: string;
  position_x?: number | null;
  position_y?: number | null;
  width?: number | null;
  height?: number | null;
  rotation?: number;
  z_index?: number;
  pendingSync?: boolean;
}

export interface TeamMember {
  id: string;
  name: string;
  role: string;
  email: string;
  avatar?: string;
  // `guest` : confrère invité sur une affaire, sans cabinet à lui (server/guestAccessGuard.ts).
  system_role: 'admin' | 'manager' | 'administratif' | 'pm' | 'user' | 'guest';
  manager_id?: string | null;
  senderOption?: 'agency' | 'personal';
  defaultEmailTemplate?: string;
  phone?: string;
  address?: string;
  jobTitle?: string;
  department?: string;
  /** Préférence personnelle : afficher ses propres contacts personnels dans la liste (défaut : oui). */
  showPersonalContacts?: boolean;
  /** Signature de courrier personnelle, ajoutée aux nouveaux messages rédigés dans l'application. */
  mailSignature?: string;
  /** Adresse d'envoi personnelle dans le cabinet ACTIF (une par cabinet : un même compte n'écrit pas depuis la même adresse dans chaque agence). */
  mailSenderEmail?: string;
  tenantId?: string | null;
  // Platform back-office access — orthogonal to system_role (see
  // server/superAdminAuth.ts). Only ever set on the current user's own
  // profile via GET /api/me, never on other TeamMember rows.
  isSuperAdmin?: boolean;
  /** Fonctions expérimentales activées par le superadmin pour le cabinet ACTIF (server/experimentalFeatures.ts). */
  experimentalFeatures?: string[];
  /**
   * Administrateur sans second facteur : le serveur refuse tout /api sauf /api/me
   * (server/adminMfaPolicy.ts) et l'interface n'affiche que l'inscription TOTP.
   */
  mfaEnrollmentRequired?: boolean;
  /**
   * Les cabinets où cette personne exerce — servi par GET /api/me pour le
   * seul compte courant, jamais sur les autres lignes d'équipe. Presque
   * toujours un seul élément ; plusieurs pour un architecte associé à
   * plusieurs structures (voir supabase/migrate_tenant_memberships.sql).
   */
  tenants?: TenantMembership[];
}

/** Une adhésion : un cabinet, et le rôle qu'on y tient. */
export interface TenantMembership {
  tenantId: string;
  name: string | null;
  /** Rôle métier libre, tel qu'affiché (« Architecte associé »...). */
  role: string | null;
  /** Rôle système, qui décide des droits DANS ce cabinet. */
  systemRole: string | null;
  /** Le cabinet sur lequel une session s'ouvre par défaut. */
  isDefault: boolean;
  /** Le cabinet servi à la requête en cours. */
  isActive: boolean;
}

export interface Milestone {
  id: string;
  project_id?: string;
  proposal_id?: string;
  tender_id?: string;
  title: string;
  due_date: string;
  completed: boolean;
  duration_days?: number;
  dependencies?: string[]; // Array of milestone IDs
}

export interface TenderSpecialty {
  id: string;
  tender_id: string;
  specialty_name: string;
  contact_id?: string;
  contact_name?: string;
}

export interface TenderEvaluationCriterion {
  id?: string;
  tender_id?: string;
  label: string;
  weight_pct: number;
  sort_order?: number;
}

// Un membre du groupement retenu à l'issue de la consultation (architecte
// mandataire, bureau d'études, économiste...) — voir
// supabase/migrate_tender_groupement_retenu.sql. contact_id, quand renseigné,
// est ce qui permettra plus tard de retrouver les opérations sur lesquelles
// un bureau d'études donné a déjà été retenu ; name est un repli en texte
// libre pour un membre qui n'est pas (encore) une fiche Contact du cabinet.
export interface TenderGroupementMembre {
  id?: string;
  tender_id?: string;
  role: string;
  contact_id?: string | null;
  name?: string | null;
  sort_order?: number;
}

export interface Tender {
  bid_costs?: import("../shared/bidCosts").Costs | null;
  dce_review?: import('../shared/dceReview').DceReview | null;
  partner_analysis?: {
    specialties: string[];
    exclusivity: 'totale' | 'partielle' | 'aucune' | 'indeterminee';
    excerpt: string | null;
  } | null;
  project_category?: string | null;
  project_facets?: Record<string, string> | null;
  bid_assessment?: import('../shared/tenderDecision').Assessment | null;
  consultation_summary?: string | null;
  /** Adresse du DCE sur le profil d'acheteur (PUT /api/tenders/:id/dce-url). */
  dce_url?: string | null;
  /** Mail de contact lu dans l'avis BOAMP ou TED. */
  contact_email?: string | null;
  id: string;
  title: string;
  client: string;
  submission_deadline: string;
  status: 'Draft' | 'Submitted' | 'Won' | 'Lost';
  value: number;
  notes: string;
  description?: string;
  mandataire_id?: string;
  mandataire_name?: string;
  type?: string;
  surface?: number;
  construction_cost?: number;
  honoraires_percent?: number;
  complexity_rate?: number;
  base_fee_percent?: number;
  miqcp_assessment?: string; // JSON string — MiqcpAssessment (Guide MIQCP complexity wizard)
  mandatory_visit?: boolean;
  visit_date?: string;
  withdrawal_deadline?: string;
  specialties_list?: TenderSpecialty[];
  milestones_list?: Milestone[];
  evaluation_criteria_list?: TenderEvaluationCriterion[];
  archived?: boolean;
  ville_execution?: string;
  // Adresse du site du chantier (carte, distance et isochrones de l'onglet Aperçu).
  adresse_terrain?: string | null;
  site_lat?: number | null;
  site_lon?: number | null;
  // Enveloppe prévisionnelle des honoraires — saisie manuellement ou
  // recherchée par l'IA dans le DCE (plan Enterprise). Résultat de la
  // consultation, une fois connu : groupement retenu (plusieurs entreprises
  // possibles — architecte, bureau d'études, économiste) et montant des
  // honoraires réellement obtenus. Le pourcentage honoraires/enveloppe se
  // calcule à l'affichage, jamais stocké.
  enveloppe_previsionnelle?: number | null;
  groupement_retenu_list?: TenderGroupementMembre[];
  honoraires_retenus_montant?: number | null;
  /** Courrier de non-retenue lu et honoraires des concurrents estimés (PUT /api/tenders/:id/rejection-letter). */
  resultat_consultation?: import('./components/RejectionLetterAnalysis').RejectionTender['resultat_consultation'];
  // Onglet Honoraires (MAPA uniquement, src/pages/TenderDetail.tsx) : calcul
  // des honoraires et répartition entre cotraitants, exactement comme dans
  // une proposition (src/components/HonorairesSection.tsx). `value` porte
  // déjà le montant des honoraires (voir tenders_valuation_label).
  fee_distribution?: string; // JSON string, même format que Proposal.fee_distribution
  vat_rate?: number;
  decimal_precision?: number;
  // Exclusivité demandée aux cotraitants — 'totale' (interdit de répondre
  // dans une autre équipe, tous lots confondus), 'partielle' (interdit
  // seulement sur le même lot/la même spécialité), ou absente (aucune
  // exigence). Onglet Partenaires.
  exclusivite?: 'totale' | 'partielle' | null;
  /** Créé hors ligne, pas encore parvenu au serveur (voir src/lib/offlineQueue.ts). */
  pendingSync?: boolean;
}

// Une sollicitation d'un bureau d'études pour une spécialité donnée — onglet
// Partenaires d'un appel d'offres. Indépendante de TenderSpecialty : pour
// une même spécialité on consulte souvent plusieurs entreprises avant d'en
// retenir une. Voir GET/POST /api/tender-partner-solicitations
// (server/routes/tenderPartnerSolicitations.ts).
export interface TenderPartnerSolicitation {
  other_team?: import('../shared/partnerMatch').Declaration;
  id: string;
  tender_id: string;
  specialty_name: string;
  contact_id: string;
  status: 'a_solliciter' | 'sollicite' | 'relance' | 'accepte' | 'decline';
  sent_at?: string | null;
  last_relance_at?: string | null;
  relance_count: number;
  response_notes?: string | null;
  created_at?: string;
}

// Une autre affaire du cabinet dont le résultat (groupement retenu) est
// connu, retrouvée par type de procédure ou spécialités communes — voir
// GET /api/tenders/:id/candidatures-similaires (server/routes/tenders.ts).
export interface SimilarTender {
  id: string;
  title: string;
  client: string;
  type?: string | null;
  groupement_retenu_list: TenderGroupementMembre[];
  honoraires_retenus_montant?: number | null;
  enveloppe_previsionnelle?: number | null;
  submission_deadline?: string | null;
}

// Dossier de candidature — voir supabase/migrate_tender_dossier.sql
export interface TenderCompetitor {
  id: string;
  tender_id: string;
  name: string;
  info?: string;
  risk_level: 'faible' | 'moyen' | 'eleve';
  created_at?: string;
}

export type TenderPieceSection = 'candidature' | 'offre_technique' | 'offre_financiere';
export type TenderPieceStatus = 'a_fournir' | 'fournie' | 'detectee_ia';

export interface TenderPieceRequise {
  id: string;
  tender_id: string;
  section: TenderPieceSection;
  label: string;
  obligatoire: boolean;
  quantity_required?: number;
  status: TenderPieceStatus;
  source_hint?: string;
  document_id?: string;
  created_at?: string;
}

export interface TenderReference {
  id: string;
  tender_id: string;
  project_id?: string;
  custom_reference_id?: string;
  required: boolean;
  created_at?: string;
  // Champs de lecture, joints côté serveur pour l'affichage (nom, client...)
  name?: string;
  client?: string;
  category?: string;
  end_date?: string;
  source?: 'project' | 'manual';
}

export interface TenderMethodologyNote {
  id: string;
  tender_id: string;
  title: string;
  content: string;
  status: 'a_rediger' | 'redige';
  sort_order: number;
  created_at?: string;
  updated_at?: string;
}

export interface TenderActivityNote {
  id: string;
  tender_id: string;
  author_name: string;
  content: string;
  created_at: string;
}

export type TenderSourceType = 'rss' | 'boamp' | 'ted';
export type BoampTypeMarche = 'TRAVAUX' | 'SERVICES' | 'FOURNITURES';

// Critères propres au connecteur BOAMP (server/tenderBoampConnector.ts).
export interface BoampSourceConfig {
  departements: string[];
  types_marche: BoampTypeMarche[];
  avis_initiaux_seulement: boolean;
  jours_recents: number;
}

// Critères propres au connecteur TED (server/tenderTedConnector.ts).
export interface TedSourceConfig {
  pays: string[];
  nuts: string[];
  cpv: string[];
  avis_initiaux_seulement: boolean;
  jours_recents: number;
}

export interface TenderRssSource {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
  include_keywords: string[];
  exclude_keywords: string[];
  // 'rss' (défaut), 'boamp' ou 'ted' — chaque API n'est proposée que si son
  // connecteur est activé dans Paramètres > Marketplace.
  source_type?: TenderSourceType;
  boamp_config?: Partial<BoampSourceConfig> | null;
  ted_config?: Partial<TedSourceConfig> | null;
  last_polled_at?: string | null;
  last_error?: string | null;
}

export interface TenderRssMatch {
  id: string;
  source_id: string;
  source_name?: string | null;
  title: string;
  link?: string | null;
  description?: string | null;
  pub_date?: string | null;
  // 'watched' = surveillée par l'utilisateur (onglet "Annonces sélectionnées"),
  // seul état à partir duquel la conversion en appel d'offres est proposée.
  status: 'new' | 'read' | 'dismissed' | 'watched' | 'converted';
  tender_id?: string | null;
  created_at?: string;
  // Best-effort BOAMP-style fields extracted from the description at ingest
  // time (server/tenderFieldExtractor.ts) — absent when nothing was found.
  ville_execution?: string | null;
  pouvoir_adjudicateur?: string | null;
  montant_travaux?: number | null;
  date_limite_reponse?: string | null;
  // Type de procédure (Concours/MAPA), détecté heuristiquement dans le texte
  // de l'annonce (server/tenderFieldExtractor.ts) — repris comme
  // tenders.type à la conversion.
  type_marche?: string | null;
  // Pré-tri IA (server/routes/tenderRssAi.ts) : note de pertinence 0-100,
  // verdict déduit de la note, motif, points d'attention et identifiant
  // AO-IA-AAAA-NNN (attribué seulement aux annonces proposées).
  ai_score?: number | null;
  ai_verdict?: 'pertinent' | 'a_etudier' | 'hors_cible' | null;
  ai_reason?: string | null;
  ai_flags?: string[] | null;
  ai_ref?: string | null;
  ai_scored_at?: string | null;
}

export interface Specification {
  id: string;
  project_id: string;
  title: string;
  content: string; // JSON string
  last_updated: string;
  is_template?: boolean;
}

export interface SpecSection {
  id: string;
  title: string;
  items: SpecItem[];
}

export interface Contact {
  id: string;
  // Suivi façon CRM (supabase/migrate_contact_relations.sql) : société de
  // rattachement d'une personne, statut de la relation et prochaine relance.
  company_contact_id?: string | null;
  relation_status?: 'prospect' | 'en_discussion' | 'client' | 'partenaire' | 'inactif' | null;
  relation_reminder_on?: string | null;
  relation_reminder_note?: string | null;
  // Name fields
  prefix?: string;
  first_name: string;
  middle_name?: string;
  last_name: string;
  suffix?: string;
  nickname?: string;
  
  // Organization fields
  company_name?: string;
  job_title?: string;
  department?: string;
  
  // Email fields
  email_work?: string;
  email_home?: string;
  email_other?: string;
  email: string; // Primary email for backward compatibility/display
  
  // Phone fields
  phone_mobile?: string;
  phone_work?: string;
  phone_home?: string;
  phone_main?: string;
  phone_fax_work?: string;
  phone_fax_home?: string;
  phone_pager?: string;
  phone_other?: string;
  phone: string; // Primary phone for backward compatibility/display
  
  // Address fields (Work)
  address_work_street?: string;
  address_work_city?: string;
  address_work_state?: string;
  address_work_zip?: string;
  address_work_country?: string;
  
  // Address fields (Home)
  address_home_street?: string;
  address_home_city?: string;
  address_home_state?: string;
  address_home_zip?: string;
  address_home_country?: string;

  // Legacy/App specific fields
  address: string; // Display address
  zip: string;
  city: string;
  state: string;
  country: string;
  
  siret?: string;
  vat_number?: string;
  candidatures: string;
  affaires: string;
  logo: string;
  ca_amount: number;
  electronic_signature: string;
  contact_references: string;
  tags: string;
  category?: string;
  notes?: string;
  birthday?: string;
  website?: string;
  created_at: string;
  created_by: string;
  // Excludes the contact from the Google Contacts push sync (server/routes/
  // contactSync.ts) regardless of category — a family member or personal
  // reference entered here for reminders/notes, not meant to leave the cabinet.
  is_personal?: boolean;
  // Set server-side only (never client-writable — see server/routes/
  // contacts.ts) when is_personal is true: the one user this contact is
  // visible to. Null on a "pro" contact, which stays shared by the tenant.
  owner_user_id?: string | null;
  // Free multi-value tags, shown/edited only for the matching category
  // (src/components/ContactFormFields.tsx): corps_etat for "Entreprise"
  // contacts, specialite for "Bureau d'études" ones.
  corps_etat?: string[];
  specialite?: string[];
}

export interface ContactCategory {
  id: string;
  name: string;
}

export interface ProjectCategory {
  id: string;
  name: string;
  color?: string;
}

export interface SpecItem {
  id: string;
  code: string;
  description: string;
  material: string;
  notes: string;
}

export interface ProposalSpecialty {
  id: string;
  proposal_id: string;
  specialty_name: string;
  contact_id?: string;
  contact_name?: string;
  /** Membre du groupement (par défaut) ou sous-traitant : décide de la convention annexée au contrat. */
  role?: RoleIntervenant;
}

export type RoleIntervenant = 'cotraitant' | 'sous_traitant';

/** Ce que l'acceptation a créé, joint à la réponse du PUT (jamais enregistré). */
export interface ProposalAcceptance {
  project_id: string;
  type_moa: TypeMoa;
  contrat_id: string | null;
  /** Le contrat devait être créé et ne l'a pas été. */
  contrat_error?: string;
}

export interface Proposal {
  /** Type de maître d'ouvrage. Absent : à préciser à l'acceptation. */
  type_moa?: TypeMoa | null;
  sent_at?: string | null;
  archived_at?: string | null;
  archive_reason?: string | null;
  last_response_at?: string | null;
  last_reminder_at?: string | null;
  next_follow_up_at?: string | null;
  reminder_count?: number;
  /** Appel de relance téléphonique créé au bout d'un mois sans réponse (journal des appels). */
  callback_call_id?: string | null;
  callback_created_at?: string | null;
  signature_provider?: 'firma' | 'docuseal' | 'zoho' | null;
  signature_request_id?: string | null;
  signature_status?: string | null;
  signature_recipient_email?: string | null;
  signature_recipient_name?: string | null;
  signature_sent_at?: string | null;
  signature_completed_at?: string | null;
  signature_provider_region?: string | null;

  id: string;
  title: string;
  client_id: string;
  client_name?: string;
  amount: number;
  status: 'Draft' | 'Sent' | 'Accepted' | 'Rejected';
  description: string;
  created_at: string;
  
  // New parameters
  reference?: string;
  projet_detail?: string;
  is_entreprise?: boolean;
  nom_societe?: string;
  rcs?: string;
  representant?: string;
  qualite?: string;
  adresse_client?: string;
  cp_client?: string;
  ville_client?: string;
  telephone?: string;
  portable?: string;
  email_client?: string;
  adresse_terrain?: string;
  cp_ville_terrain?: string;
  ban_id_terrain?: string;
  city_code_terrain?: string;
  ref_cadastrale?: string;
  /** Indice de révision et date de diffusion (AAAA-MM-JJ) de l'étude de faisabilité. */
  feasibility_indice?: string | null;
  feasibility_issue_date?: string | null;
  zone_plu?: string;
  surface_parcelle?: string;
  /** JSON (`StoredParcel[]`, voir lib/terrainParcelles) des parcelles cochées sur la carte. */
  parcelles_selection?: string | null;
  /** Plan et photos insérés dans le document exporté : JSON de `ProposalIllustration[]` (src/lib/proposalIllustrations.ts). */
  illustrations?: string | null;
  /** L'opération est un ERP. Absent : déduit des champs ERP déjà saisis (`isErpOperation`). */
  is_erp?: boolean | null;
  /** `neuf` ou `rehabilitation` ; absent : déduit (voir lib/proposalSurfaces). */
  operation_nature?: string | null;
  surface_existante?: string | null;
  surface_rehabilitee?: string | null;
  nom_etablissement?: string;
  avant_trav?: string;
  apres_trav?: string;
  type_et_cat?: string;
  type_projet?: string;
  categorie_projet?: string;
  surface_plancher?: string;
  surface_plancher_ext?: string;
  surface_erp?: string;
  surface_ert?: string;
  effectif_public?: string;
  effectif_personnel?: string;
  ind?: string;
  date_modification?: string; // obsolète : plus saisi
  // MAF — type de mission (circulaire d'activités)
  maf_intercalaire?: MafIntercalaire;
  taux_mission?: number;
  part_interet?: number;
  specialties_list?: ProposalSpecialty[];
  fee_distribution?: string; // JSON string for reactgrid data
  miqcp_assessment?: string; // JSON string — MiqcpAssessment (Guide MIQCP complexity wizard)

  // New XML fields
  project_code?: string;
  project_number?: string;
  project_status?: string;
  keywords?: string;
  notes?: string;

  site_name?: string;
  site_description?: string;
  site_id?: string;
  site_address_1?: string;
  site_address_2?: string;
  site_address_3?: string;
  site_postbox?: string;
  site_city?: string;
  site_state?: string;
  site_postcode?: string;
  site_country?: string;
  site_gross_perimeter?: string;
  site_gross_area?: string;

  building_name?: string;
  building_description?: string;
  building_id?: string;

  contact_fullname?: string;
  contact_prefixtitle?: string;
  contact_givenname?: string;
  contact_middlename?: string;
  contact_familyname?: string;
  contact_suffixtitle?: string;
  contact_nameorder?: string;
  contact_id?: string;
  contact_role?: string;
  contact_department?: string;
  contact_company?: string;
  contact_companycode?: string;
  contact_fulladdress?: string;
  contact_address_1?: string;
  contact_address_2?: string;
  contact_address_3?: string;
  contact_postbox?: string;
  contact_city?: string;
  contact_state?: string;
  contact_postcode?: string;
  contact_country?: string;
  contact_email?: string;
  contact_phone?: string;
  contact_fax?: string;
  contact_web?: string;

  cad_technician_fullname?: string;
  cad_technician_prefixtitle?: string;
  cad_technician_givenname?: string;
  cad_technician_middlename?: string;
  cad_technician_familyname?: string;
  cad_technician_suffixtitle?: string;
  cad_technician_nameorder?: string;

  client_fullname?: string;
  client_prefixtitle?: string;
  client_givenname?: string;
  client_middlename?: string;
  client_familyname?: string;
  client_suffixtitle?: string;
  client_nameorder?: string;
  client_company?: string;
  client_fulladdress?: string;
  client_address_1?: string;
  client_address_2?: string;
  client_address_3?: string;
  client_postbox?: string;
  client_city?: string;
  client_state?: string;
  client_postcode?: string;
  client_country?: string;
  client_email?: string;
  client_phone?: string;
  client_fax?: string;

  ed_report_header?: string;
  custom_building?: string;
  custom_architect?: string;
  custom_client?: string;
  construction_cost?: number;
  ratio_rehab?: number;
  ratio_extension?: number;
  /** Commentaire accompagnant les ratios (€/m²), imprimé dans l'export PDF. */
  ratio_comment?: string | null;
  complexity_rate?: number;
  base_fee_percent?: number;
  exe_fee_percent?: number;
  comp_fee_percent?: number;
  vat_rate?: number;
  decimal_precision?: number;
  /** Honoraires bruts avant remise (après périmètre et arrondi) ; `amount` reste le net HT. */
  fee_gross?: number | null;
  fee_rounding?: 'none' | 'euro' | 'ten' | 'hundred' | null;
  discount_mode?: 'percent' | 'amount' | null;
  discount_value?: number | null;
  /** Mission complète ou PC seul (part `scope_share_pct` des honoraires de la mission complète). */
  mission_scope?: 'complete' | 'pc' | null;
  scope_share_pct?: number | null;
  /** Planning réglé à la main (JSON, voir src/lib/proposalPlanning.ts). */
  planning?: string | null;
  /** Créé hors ligne, pas encore parvenu au serveur (voir src/lib/offlineQueue.ts). */
  pendingSync?: boolean;
}

export interface Invoice {
  id: string;
  invoice_number: string;
  // Nullable: a Zoho-imported invoice lands with no project (Zoho has a
  // customer, not one of our projects — see zohoInvoiceToLocalRow in
  // server/zohoSync.ts) until it's attached to one from the edit modal.
  project_id: string | null;
  project_name?: string;
  // Le Maître d'Ouvrage de la facture — indépendant de project_id (une
  // facture générale ou importée d'un connecteur comptable n'a pas de
  // projet). Rempli depuis projects.client_id à la création quand les deux
  // existent, toujours modifiable ensuite (voir invoices.client_id).
  client_id?: string | null;
  // Contact à qui la facture est envoyée (comptabilité, finances...), distinct
  // du Maître d'Ouvrage ; null = le Maître d'Ouvrage lui-même.
  billing_contact_id?: string | null;
  billing_contact?: { name: string; email?: string | null; phone?: string | null } | null;
  // Lecture seule, jointe par GET /api/invoices/:id à des fins d'affichage —
  // jamais envoyée sur un POST/PUT (voir server/routes/invoices.ts).
  client?: {
    name: string;
    siret?: string | null;
    vat_number?: string | null;
    address?: string | null;
    city?: string | null;
    zip?: string | null;
    country?: string | null;
    phone?: string | null;
    email?: string | null;
  } | null;
  amount: number;
  tax_amount?: number;
  total_amount?: number;
  // 'Cancelled' : annulée dans ArchiOffice ou dans Zoho (jamais supprimée,
  // son numéro reste dans la séquence). Voir migrate_invoice_cancellation.sql.
  status: 'Draft' | 'Sent' | 'Paid' | 'Overdue' | 'Cancelled';
  // 'avoir' : montants négatifs, corrects_invoice_id désigne la facture corrigée.
  invoice_type?: 'standard' | 'acompte' | 'avoir';
  cancelled_at?: string | null;
  cancelled_source?: 'zoho_invoice' | 'zoho_books' | 'archioffice' | null;
  cancellation_reason?: string | null;
  // Facture corrigée par cet avoir ou remplacée par cette facture rectificative.
  corrects_invoice_id?: string | null;
  zoho_creditnote_id?: string | null;
  mission_id?: string;
  mission_name?: string;
  advancement_pct?: number;
  // Double numérotation : affaire_invoice_number est une référence métier
  // complémentaire par affaire ("26014-ACO-02"), affichée à côté du numéro
  // séquentiel légal (invoice_number) — jamais à sa place. phases porte la
  // ventilation par phase de mission d'un acompte (plusieurs phases par facture).
  affaire_invoice_number?: string;
  phases?: InvoicePhase[];
  due_date: string;
  issue_date: string;
  description: string;
  created_at: string;
  // Factur-X / EN 16931 fields
  seller_name?: string;
  seller_address?: string;
  seller_siret?: string;
  seller_vat_number?: string;
  seller_iban?: string;
  seller_bic?: string;
  currency?: string;
  vat_rate?: number;
  items?: InvoiceItem[];
  superpdp_id?: number;
  superpdp_status?: string;
  // Chorus Pro (facturation B2G maîtrise d'ouvrage publique)
  chorus_pro_id?: string;
  chorus_pro_status?: string;
  buyer_siret?: string;
  buyer_service_code?: string;
  engagement_number?: string;
  // Posé par la synchro Zoho (server/zohoSync.ts::flagInvoicesDeletedUpstream)
  // quand la facture liée a disparu de Zoho — jamais de suppression locale en
  // miroir, une facture déjà numérotée doit rester dans la séquence légale.
  zoho_invoice_id?: string;
  accounting_deleted_at?: string | null;
  // Modèle de document retenu (Paramètres > Modèles, voir src/lib/documentModels.ts) ;
  // null = modèle par défaut du cabinet. Figé une fois la facture envoyée.
  document_model_id?: string | null;
}

export interface InvoiceItem {
  id: string;
  description: string;
  quantity: number;
  unit_price: number;
  vat_rate: number;
}

export interface InvoicePhase {
  phase_id: string;
  phase_name: string;
  avancement_pct: number;
  montant_phase: number;
}

/** Statut de présence à une réunion de chantier : Présent, Retard, Absent Excusé, Absent Non Excusé, Non Convoqué. */
export type PresenceStatus = 'P' | 'R' | 'AE' | 'ANE' | 'NC';

export interface SiteReportAttendee {
  name: string;
  role: string;
  /** Intervenant du projet (project_stakeholders) dont cette ligne reprend la présence — absent pour une ligne saisie librement. */
  contact_id?: string;
  present: boolean;
  excused?: boolean;
  /** Statut détaillé P/R/AE/ANE. Une ligne ancienne sans ce champ se déduit de present/excused. */
  status?: PresenceStatus;
  /** Coché : cet intervenant reçoit la diffusion du CR (colonne « D » du modèle). */
  diffusion?: boolean;
}

/** Suivi d'un lot pour un CR donné (page 2 du modèle : présence, effectif, retards, intempéries). */
export interface SiteReportLotTracking {
  lot_id: string;
  status?: PresenceStatus;
  effectif?: number;
  /** Ancien indicateur oui/non, remplacé par les retards chiffrés ci-dessous (repris tel quel à l'export tant qu'ils sont vides). */
  retard_execution?: boolean;
  /** Retard d'exécution, en jours, constaté sur la semaine écoulée. */
  retard_semaine?: number;
  /** Retard d'exécution cumulé depuis le début du chantier, en jours. */
  retard_cumule?: number;
  retard_remise_docs?: boolean;
  /** Retard de remise des documents, en jours (remplace la case oui/non ci-dessus). */
  retard_docs_jours?: number;
  intemperies?: boolean;
  /** Jours d'intempéries sur la période (remplace la case oui/non ci-dessus). */
  intemperies_jours?: number;
  convoque_reunion_suivante?: boolean;
  /** Lieu de la prochaine réunion ; absent = « Sur site ». */
  lieu?: string;
  /** Heure de convocation (HH:MM) quand les entreprises sont convoquées à des heures différentes. */
  heure?: string;
  /**
   * Ancien choix travaux (W) / documents (D), remplacé par `batiment_ids`. Relu par
   * `batimentsDuLot` (src/lib/siteReportLotSuivi.ts) tant qu'aucun bâtiment n'est coché.
   */
  concerned?: 'W' | 'D' | 'WD';
  /** Bâtiments du chantier (registre `chantier_decoupage`) concernés par ce lot : WETLAB, DRYLAB... */
  batiment_ids?: string[];
  /** Pénalités appliquées au lot sur ce compte-rendu (remplacent « Retard docs »). */
  penalites?: PenaliteLot[];
  /** Intempéries constatées pour le lot sur ce compte-rendu (remplacent la colonne de jours). */
  intemperies_list?: IntemperieLot[];
}

/** Une pénalité : type selon le CCAP/CCTP, nombre de jours (ou d'occurrences) et montant par jour. */
export interface PenaliteLot {
  id: string;
  type: 'retard_execution' | 'absence_reunion' | 'retard_documents' | 'retard_reserves' | 'proprete_securite' | 'autre';
  /** Intitulé libre, utile pour le type « autre ». */
  motif?: string;
  jours: number;
  /** Montant par jour, en euros. */
  montant_jour: number;
}

/** Un épisode d'intempéries, avec le nombre de jours perdus (demi-journées admises). */
export interface IntemperieLot {
  id: string;
  /**
   * Une intempérie touche plusieurs entreprises : elle est saisie une fois puis recopiée dans le
   * suivi de chaque lot concerné, avec le même `groupe` pour la retrouver et la retirer d'un coup.
   */
  groupe?: string;
  type: 'pluie' | 'gel' | 'neige' | 'vent' | 'canicule' | 'autre';
  /** Jour de l'épisode (AAAA-MM-JJ). */
  date?: string;
  jours: number;
}

export interface SiteReport {
  id: string;
  project_id: string;
  date: string;
  report_number: number;
  pageFormat?: 'portrait' | 'landscape';
  stakeholders?: { name: string; role: string }[];
  companies?: { name: string; trade: string }[];
  meetingNotes?: string;
  nextMeeting?: string;
  meteo?: string;
  temperature?: number;
  effectif_total?: number;
  attendance?: SiteReportAttendee[];
  lot_tracking?: SiteReportLotTracking[];
  /** Heure de convocation par défaut (HH:MM) à la prochaine réunion, pour tous les lots ; chaque lot peut avoir la sienne. */
  heure_convocation?: string | null;
  statut?: 'brouillon' | 'diffuse' | 'archive';
  decisions?: { auteur: string; texte: string; tag: 'planning' | 'technique' | 'financier' }[];
  /** Créé hors ligne, pas encore atteint le serveur — voir src/lib/offlineQueue.ts. */
  /** Bâtiment et phase du registre du chantier visés ; absents = toute l'opération. */
  batiment_id?: string | null;
  phase_id?: string | null;
  pendingSync?: boolean;
}

export interface SiteReportNote {
  id: string;
  report_id: string;
  /** Rubrique du CR — texte libre, personnalisable par l'architecte (pas de liste fermée). */
  category: string;
  note_number: number;
  responsible_company?: string;
  issue_date: string;
  due_date?: string;
  realization_date?: string;
  status: 'open' | 'done' | 'A FAIRE' | 'EN COURS' | 'LEVÉE' | 'URGENT';
  text: string;
  lot_concerne?: string;
  photo_url?: string;
  /** Photos de la rubrique (URL de stockage privé), incluses ou non au PDF selon le réglage d'export. */
  photos?: string[];
  position?: { x: number; y: number };
  description?: string;
  statut?: 'A FAIRE' | 'EN COURS' | 'LEVÉE' | 'URGENT';
}

export interface Observation {
  id: string;
  project_id: string;
  lot_id?: string;
  lot?: Pick<ProjectLot, 'id' | 'lot_number' | 'lot_title'>;
  contact_id?: string;
  /** Observation adressée à plusieurs lots : tous les lots visés (`lot_id` = le premier). Vide = un seul lot. */
  lot_ids?: string[] | null;
  /** Tout corps d'état : l'observation vise tous les lots (`lot_id` nul). */
  tce?: boolean | null;
  /** Autres intervenants (fiches contact) qui reçoivent l'observation à la diffusion, en plus des entreprises des lots. */
  contact_ids?: string[] | null;
  /** Adressée à l'agence (maîtrise d'œuvre) : devient une tâche de l'onglet Tâches (server/taskSync.ts). */
  pour_agence?: boolean | null;
  texte: string;
  statut: 'À faire' | 'En cours' | 'Levée' | 'Urgent' | 'Refusée';
  due_date?: string;
  created_report_id?: string;
  created_report_number?: number;
  /** Date du compte rendu qui a émis l'observation (AAAA-MM-JJ). */
  created_report_date?: string | null;
  /** Date du compte rendu qui a levé l'observation. */
  resolved_report_date?: string | null;
  resolved_report_id?: string;
  resolved_report_number?: number;
  number?: number;
  created_at?: string;
  report_ids?: string[];
  type?: 'observation' | 'reserve' | 'a_faire';
  /** Réserve de l'AOR (OPR) qui reprend cette observation, et son numéro. */
  reserve_id?: string | null;
  reserve_number?: number | null;
  urgence?: 'normal' | 'urgent' | 'bloquant';
  photos?: string[];
  /** Réponse apportée à l'observation (entreprise, maîtrise d'œuvre), saisie dans l'onglet Observations. */
  reponse?: string | null;
  batiment_id?: string | null;
  phase_id?: string | null;
  /** Posé côté client tant que la création n'a pas atteint le serveur (voir src/lib/offlineQueue.ts). */
  pendingSync?: boolean;
}

export interface DPGFItem {
  id: string;
  project_id: string;
  designation: string;
  unite: string;
  quantite_prevue: number;
  prix_unitaire_ht: number;
}

export interface Situation {
  id: string;
  project_id: string;
  numero_situation: number;
  date_situation: string;
  etat: 'Brouillon' | 'Validée' | 'Payée';
}

export interface DetailSituation {
  id: string;
  situation_id: string;
  dpgf_item_id: string;
  pourcentage_avancement: number;
}

export interface ArticleType {
  id: string;
  code_nacre: string;
  designation: string;
  texte_cctp_standard: string;
}

export interface LigneOuvrage {
  id: string;
  id_lot: string;
  id_article_type: string;
  description_adaptee: string;
}

export interface DonneeChiffree {
  id_ligne_ouvrage: string;
  quantite: number;
  prix_unitaire: number;
  unite: string;
}

export type MeetingType = 'projet' | 'visite_candidature' | 'visite_proposition';

export interface MeetingAttendee {
  id: string;
  meeting_id?: string;
  contact_id: string;
  role?: string;
  contact?: Pick<Contact, 'id' | 'first_name' | 'last_name' | 'company_name' | 'job_title' | 'phone_mobile' | 'phone_work' | 'phone' | 'email' | 'email_work' | 'email_home'>;
}

export interface MeetingPhoto {
  id: string;
  meeting_id: string;
  file_url: string;
  caption?: string;
  uploaded_at: string;
  /** Posé côté client tant que l'envoi n'a pas atteint le serveur (voir src/lib/offlineQueue.ts). */
  pendingSync?: boolean;
  /** Aperçu local (`URL.createObjectURL`) affiché à la place du fichier tant que `pendingSync` est vrai. */
  localPreviewUrl?: string;
}

// ── Agents IA ──────────────────────────────────────────────────────────────

export type AgentContextScope = 'meetings' | 'contacts' | 'projects' | 'documents' | 'tasks';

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
  created_at: string;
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
  tokens_used: number;
  remaining_balance: number;
}

// ── Meetings ────────────────────────────────────────────────────────────────

export interface Meeting {
  id: string;
  tenant_id?: string;
  project_id?: string;
  proposal_id?: string;
  tender_id?: string;
  type: MeetingType;
  title: string;
  date: string;
  /** Texte brut des notes, recalculé depuis `notes_doc` à chaque enregistrement (agents, exports, recherche). */
  notes?: string;
  /** Notes en blocs : document Tiptap (src/lib/meetingNotesDoc.ts). Absent pour les notes saisies avant les blocs. */
  notes_doc?: unknown;
  created_at: string;
  updated_at?: string;
  photos?: MeetingPhoto[];
  attendees?: MeetingAttendee[];
  /** Posé côté client tant que la création n'a pas atteint le serveur (voir src/lib/offlineQueue.ts). */
  pendingSync?: boolean;
}

// ── Croquis de réunion et de compte-rendu ───────────────────────────────────

/**
 * Croquis rattaché à une réunion OU à un compte-rendu de chantier (jamais les
 * deux : contrainte `croquis_one_parent`). Table `croquis`,
 * `supabase/migrate_croquis.sql`. Les éléments dessinés vivent dans `scene`.
 */
export interface Croquis {
  id: string;
  tenant_id?: string;
  project_id?: string | null;
  meeting_id?: string | null;
  site_report_id?: string | null;
  title: string;
  scene: CroquisScene;
  /** Référence du fond (plan ou photo) ; absent ou `null` = feuille blanche. */
  bg_path?: string | null;
  /** Opacité du fond, de 0,05 à 1. */
  bg_opacity: number;
  bg_width?: number | null;
  bg_height?: number | null;
  /** Aperçu PNG inséré dans les exports PDF et Word. */
  preview_path?: string | null;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
  /** Posé côté client tant que l'écriture n'a pas atteint le serveur (voir src/lib/offlineQueue.ts). */
  pendingSync?: boolean;
}

/**
 * Catégorie d'une mission du contrat, reprise de la répartition des
 * propositions (`FeeDistributionGrid`, `Proposals.tsx`) pour que les deux
 * écrans classent les missions de la même façon : mission de base, mission
 * d'exécution, ou mission complémentaire ajoutée pour cette affaire.
 * Facultative : une mission enregistrée avant l'existence de ce champ est
 * traitée comme `'base'`.
 */
export type ContratMissionCategory = 'base' | 'exe' | 'complementaire';

export interface ContratMOEMission {
  id: string;
  name: string;
  pct?: number;
  incluse: boolean;
  category?: ContratMissionCategory;
  /** Libellé de la tranche (ferme ou conditionnelle) reprise de la proposition, le cas échéant. */
  tranche?: string;
  /**
   * Part de l'agence (en %) sur cette mission, reprise de la répartition de la
   * proposition (`percentages.architect`). Absente : l'agence a le solde des
   * parts des cotraitants (voir `src/lib/repartitionContrat.ts`).
   */
  part_agence?: number;
  /** Délai d'exécution de la mission, en jours calendaires (planning de la proposition). */
  duree_jours?: number;
  /** Jour de démarrage prévisionnel depuis `date_debut` du contrat (0 = premier jour). */
  debut_jours?: number;
}

/**
 * TVA d'un membre du groupement. Tous les cotraitants ne sont pas assujettis
 * (micro-entreprise, franchise en base) : le taux appliqué aux honoraires est
 * donc propre à chaque membre, pas au contrat.
 * `tva_applicable` absent vaut « assujetti » (le cas courant) et `tva_rate`
 * absent vaut le taux de droit commun (20 %).
 */
export interface ContratMembreTVA {
  tva_applicable?: boolean;
  tva_rate?: number;
}

export interface ContratCotraitant extends ContratMembreTVA {
  id: string;
  contact_id?: string;
  contact_name?: string;
  specialty?: string;
  fee_pct?: number;
  montant_honoraires?: number;
  /**
   * Part du cotraitant (en %) mission par mission, clé = `ContratMOEMission.id`,
   * reprise de la répartition de la proposition. `fee_pct` n'en est que la
   * moyenne pondérée : une note d'honoraires repart de ces parts, et de
   * `fee_pct` seulement pour une mission absente. Dans le jsonb, sans migration.
   */
  parts_missions?: Record<string, number>;
  /**
   * Ce cotraitant est le mandataire du groupement : son logo et ses coordonnées
   * tiennent l'en-tête principal des documents. Absent chez tous : le mandataire
   * est le cabinet. Dans le jsonb `cotraitants`, donc sans migration.
   */
  mandataire?: boolean;
}

/**
 * Qui règle ce sous-traitant : l'agence (comptabilité agence, par défaut),
 * un cotraitant du même contrat (son `id` dans `ContratMOE.cotraitants`), ou
 * le maître d'ouvrage directement (`'moa'`, hors comptabilité agence).
 * Remplace l'ancien booléen `paiement_direct_moa` — un sous-traitant peut
 * être réglé par n'importe lequel des membres du groupement, pas seulement
 * l'agence ou le MOA.
 */
export type ContratSousTraitantPayeur = 'agence' | 'moa' | string;

export interface ContratSousTraitant extends ContratMembreTVA {
  id: string;
  contact_id?: string;
  contact_name?: string;
  specialty?: string;
  montant?: number;
  payeur?: ContratSousTraitantPayeur;
  /** @deprecated remplacé par `payeur` ('moa' vaut pour l'ancien `true`) — conservé en lecture pour les contrats déjà enregistrés. */
  paiement_direct_moa?: boolean;
}

export type TypeMoa = 'prive' | 'public' | 'copropriete';

/** Forme du groupement : chacun répond de sa part, ou le mandataire (ou tous) répond de l'ensemble. */
export type FormeGroupement = 'conjoint' | 'conjoint_mandataire_solidaire' | 'solidaire';

/** Conventions annexées au contrat (colonne jsonb `conventions`). Absent vaut « annexée ». */
export interface ContratConventions {
  forme?: FormeGroupement;
  cotraitance?: boolean;
  sous_traitance?: boolean;
}

/** Le maître d'ouvrage tel que la proposition le désigne (à défaut, la fiche contact est lue à l'impression). */
export interface ContratMaitreOuvrage {
  /** `particulier` : consommateur, le contrat porte la rétractation et le médiateur de la consommation. */
  type?: 'particulier' | 'societe';
  societe?: string;
  rcs?: string;
  representant?: string;
  qualite?: string;
  adresse?: string;
  telephone?: string;
  email?: string;
}

/** Conditions chiffrées du contrat. Absent : valeur de `CONDITIONS_PAR_DEFAUT` (contratDetails.ts), ou clause omise. */
export interface ContratConditions {
  tva_rate?: number;
  taux_horaire_ht?: number;
  delai_paiement_jours?: number;
  delai_approbation_jours?: number;
  reunion_supplementaire_ht?: number;
  indemnite_resiliation_pct?: number;
  penalite_plafond_pct?: number;
  devolution?: 'lots' | 'generale' | 'groupement';
  mediateur?: string;
}

/** Tâche ou jalon du planning de la proposition, hors honoraires (durée d'instruction, dépôt...). */
export interface ContratJalon { nom: string; debut_jours: number; duree_jours: number }

/** Programme ERP repris de la proposition. */
export interface ContratErp {
  etablissement?: string;
  type_categorie?: string;
  avant_travaux?: string;
  apres_travaux?: string;
  surface_erp?: number;
  surface_ert?: number;
  effectif_public?: number;
  effectif_personnel?: number;
}

/** Informations du contrat reprises de la proposition (colonne jsonb `details`), modifiables ensuite. */
export interface ContratDetails {
  proposition_id?: string;
  proposition_reference?: string;
  proposition_indice?: string;
  maitre_ouvrage?: ContratMaitreOuvrage;
  objet?: string;
  programme?: string;
  ref_cadastrale?: string;
  surface_terrain?: number;
  zone_plu?: string;
  type_projet?: string;
  categorie_projet?: string;
  surface_existante?: number;
  surface_rehabilitee?: number;
  surface_extension?: number;
  erp?: ContratErp;
  /** Honoraires avant remise et remise accordée, seulement quand il y a une remise. */
  honoraires_brut?: number;
  remise?: number;
  /** Prestations et frais annexes décrits dans le document de la proposition, une ligne par élément. */
  prestations?: string;
  couts_annexes?: string;
  jalons?: ContratJalon[];
  conditions?: ContratConditions;
}

export interface ContratMOE {
  id: string;
  tenant_id?: string;
  numero?: string;
  type_contrat: 'construction_neuve' | 'rehabilitation' | 'concours' | 'amo' | 'diagnostic' | 'urbanisme';
  type_moa: TypeMoa;
  status: 'Brouillon' | 'Envoyé' | 'Signé' | 'Résilié';
  client_id?: string;
  client_name?: string;
  project_id?: string;
  project_name?: string;
  intitule_projet?: string;
  adresse_travaux?: string;
  surface_plancher?: number;
  budget_previsionnel?: number;
  mode_honoraires: 'forfait' | 'pourcentage';
  montant_honoraires?: number;
  taux_honoraires?: number;
  indice_revision?: string;
  date_debut?: string;
  date_fin?: string;
  missions_list?: ContratMOEMission[];
  cotraitants?: ContratCotraitant[];
  sous_traitants?: ContratSousTraitant[];
  conventions?: ContratConventions;
  details?: ContratDetails;
  delai_execution?: number;
  penalites_retard?: number;
  clause_resiliation?: string;
  clause_propriete_intellectuelle?: boolean;
  clause_mediation?: boolean;
  assureur?: string;
  numero_police?: string;
  notes?: string;
  created_at?: string;
  updated_at?: string;
}

export interface NoteHonorairePhase {
  phase_id: string;
  phase_name: string;
  /**
   * Sur les `phases` de la note : le pourcentage de la mission facturé dans
   * cette note pour TOUT le groupement — la seule valeur d'avancement saisie,
   * les montants de chaque membre s'en déduisant par répartition.
   * Sur les `phases` d'un intervenant : n'est plus renseigné (c'est `part_pct`
   * qui porte sa quote-part) ; conservé en lecture pour les notes
   * enregistrées avant cette refonte, où chaque intervenant portait son
   * propre avancement.
   */
  avancement_pct: number;
  /** Cumul du groupement avant cet acompte, par mission. */
  avancement_precedent_pct?: number;
  montant_phase: number;
  /**
   * Quote-part de l'intervenant dans le montant groupement de cette mission
   * (%) — par exemple l'agence 60 % et un cotraitant 40 % de l'esquisse.
   * Sur les `phases` de la note elle-même, c'est la part de l'agence.
   * Les parts d'une mission totalisent normalement 100 % ; ce qu'un membre
   * règle à un sous-traitant se déduit ensuite de son propre montant.
   */
  part_pct?: number;
}

export interface NoteHonoraireCotraitant {
  contact_id?: string;
  nom: string;
  /** Ventilation par mission (ESQ, APS...) — même détail que la ventilation agence. */
  phases?: NoteHonorairePhase[];
  montant_ht: number;
  tva_rate: number;
  montant_ttc: number;
}

export interface NoteHonoraireSousTraitant {
  contact_id?: string;
  nom: string;
  /** Ventilation par mission (ESQ, APS...) — même détail que la ventilation agence. */
  phases?: NoteHonorairePhase[];
  montant_ht: number;
  tva_rate: number;
  montant_ttc: number;
  /** cf. ContratSousTraitantPayeur — reprise depuis le contrat à la création de la note. */
  payeur?: ContratSousTraitantPayeur;
  /** @deprecated remplacé par `payeur`. */
  paiement_direct_moa?: boolean;
}

// ─── MAF — Déclaration des activités professionnelles ────────────────────────

export type MafIntercalaire =
  | 'jaune' | 'vert' | 'ami' | 'grand_chantier'
  | 'violet' | 'orange_clair' | 'orange_fonce'
  | 'bleu' | 'rose' | 'tabac' | 'gris' | 'puc';

export interface MafProjectData {
  id: string;
  tenantId: string;
  projectId?: string;
  declarationYear: number;
  intercalaire: MafIntercalaire;
  // Financier annuel
  montantCumulFinAnnee?: number;
  montantCumulAnneePrecedente?: number;
  // Honoraires
  honorairesHt?: number;
  // Cas particuliers
  pucAssureur?: string;
  conventionSpeciale?: string;
  accordGarantieMaf?: boolean;
  cotisationProvisionnelle?: number;
  tauxCotisationPermil?: number;
  notes?: string;
  statut?: 'brouillon' | 'declaree';
  sourceSituationId?: string;
  sourceSituationDate?: string;
  sourceSituationNumero?: number;
  createdAt?: string;
  updatedAt?: string;
  // Champs projet joints (lecture seule, depuis projects)
  project?: Partial<Project>;
}

export interface MafCostResult {
  montantM: number;
  assiette: number;
  cotisationEstimee: number;
  intercalaire: MafIntercalaire;
  label: string;
  tauxPermil: number;
}

export interface MafSummaryIntercalaire {
  entries: (MafProjectData & { project?: Partial<Project> })[];
  totalAssiette: number;
  cotisationEstimee: number;
  tauxPermil: number;
}

export interface MafSummary {
  year: number;
  numeroAdherent?: string;
  intercalaires: Partial<Record<MafIntercalaire, MafSummaryIntercalaire>>;
  cotisationTotaleEstimee: number;
}

// ─── Guide MIQCP — Assistant de calcul de la complexité et du taux d'honoraires ──

export interface MiqcpCriterionScore {
  criterionId: string; // ex. 'contexte_1'
  score: -2 | -1 | 0 | 1 | 2;
}

export interface MiqcpAssessment {
  domaineCode: string;
  ouvrageCode: string;
  montantTravauxHT: number;
  criteriaScores: MiqcpCriterionScore[];
  tauxReference: number;
  coefficientComplexite: number;
  tauxApplicable: number;
  computedAt: string;
}

export interface NoteHonoraires {
  id: string;
  tenant_id?: string;
  project_id: string;
  contrat_id?: string;
  numero?: string;
  date?: string;
  objet?: string;
  status: 'Brouillon' | 'Envoyée' | 'Payée';
  phases?: NoteHonorairePhase[];
  montant_ht: number;
  tva_rate: number;
  montant_tva: number;
  montant_ttc: number;
  cotraitants_facturation?: NoteHonoraireCotraitant[];
  sous_traitants_facturation?: NoteHonoraireSousTraitant[];
  /** Cumul agence hors cette note, instantané pris à l'enregistrement. */
  montant_cumule_precedent_ht?: number;
  /** Cumul agence note comprise (montant_cumule_precedent_ht + montant_ht). */
  montant_cumule_ht?: number;
  /** % du contrat MOE (honoraires révisés) facturé par l'agence, note comprise. */
  pct_facturation_cumule?: number;
  /** Facture brouillon générée depuis cette note (agence uniquement), s'il y en a une. */
  invoice_id?: string | null;
  notes?: string;
  created_at?: string;
  updated_at?: string;
}

/** Saisies du calcul d'effectif ERP de la fiche, gardées avec l'affaire. */
export interface ErpCalcul {
  /** Nature pour laquelle les quantités ont été saisies : elles ne valent pas pour une autre. */
  nature?: string;
  quantites?: Record<string, string>;
  declare?: string;
  sous_sol?: string;
  etages?: string;
}
