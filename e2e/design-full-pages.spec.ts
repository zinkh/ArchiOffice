import { test, expect } from '@playwright/test';

// Full application routes, not component fixtures. Synthetic auth is intercepted
// in the browser only; never contact an actual Supabase or application server.
const userId='00000000-0000-4000-8000-000000000001';
const tenantId='00000000-0000-4000-8000-000000000002';
const projectId='00000000-0000-4000-8000-000000000003';
const stamp='2026-12-01T10:00:00Z';
const user={id:userId,aud:'authenticated',role:'authenticated',email:'audit@example.invalid',
  created_at:stamp,updated_at:stamp,email_confirmed_at:stamp,app_metadata:{provider:'email',providers:['email'],system_role:'admin'},
  user_metadata:{name:'Architecte de recette',role:'admin'},factors:[]};
const project={id:projectId,name:'École de recette fictive',client:'Maître d’ouvrage fictif',status:'In Progress',
  budget:240000,construction_cost:240000,remuneration:24000,start_date:'2026-11-01',end_date:'2027-06-30',
  description:'Opération de test, aucune donnée réelle.',project_code:'AUDIT-001',is_chantier:true,is_complete_mission:true,
  progression:30,project_manager:userId,cotraitants_list:[],stakeholders_list:[],lots_list:[],categories_list:[]};
const historicalVisa={id:'audit-visa-history',project_id:projectId,title:'Visa historique fictif',date:'2026-12-01',status:'pending'};
const auditContact={id:'audit-contact',first_name:'Camille',last_name:'Recette',company_name:'Entreprise fictive',email:'camille@example.invalid',phone:'',category:'entreprise'};
const auditTask={id:'audit-task',project_id:projectId,title:'Contrôler le dossier fictif',description:'Tâche de recette',start_date:'2026-12-19',end_date:'2026-12-23',due_date:'2026-12-23',progress:30,dependencies:[],status:'in_progress',priority:'normal',assignee_id:userId};
const invoice={id:'audit-invoice',invoice_number:'AUDIT-F001',project_id:projectId,project_name:project.name,amount:2400,tax_amount:480,
  total_amount:2880,status:'Draft',issue_date:'2026-12-01',due_date:'2027-01-01',description:'Note fictive',created_at:stamp,vat_rate:20};
const tenderId='00000000-0000-4000-8000-000000000004';
const tender={id:tenderId,title:'Consultation fictive — École de recette',client:'Maître d’ouvrage fictif',type:'MAPA',status:'Draft',submission_deadline:'2027-01-20',value:24000,construction_cost:240000,notes:'Dossier de recette sans données réelles',specialties_list:[],milestones_list:[],evaluation_criteria_list:[],archived:false};
const settings={id:'audit-settings',agencyName:'Cabinet de recette fictif',onboardingCompletedAt:stamp,address:'Adresse fictive',email:'audit@example.invalid'};
const data: Record<string,unknown>={
  '/api/health':{ok:true},
  '/api/billing/storage':{plan:'pro',used_bytes:104857600,limit_bytes:10737418240,breakdown:null},
  '/api/admin/is-admin':{isAdmin:false},
  '/api/agent-missions/pending':{review_count:0,truncated:false,items:[]},
  '/api/agent-changes/pending':{change_count:0,truncated:false,items:[]},
  ['/api/projects/'+projectId+'/phase-notes']:[],
  ['/api/projects/'+projectId+'/notices']:[],
  ['/api/tenders/'+tenderId]:tender,
  ['/api/tenders/'+tenderId+'/candidatures-similaires']:[],
  '/api/tender-ai-criteria':{criteria:''},
  '/api/tender-rss-sources':[],
  '/api/tender-rss-matches':[],
  '/api/tender-competitors':[],
  '/api/tender-pieces':[{id:'audit-piece',tender_id:tenderId,section:'candidature',label:'Attestation fictive',obligatoire:true,status:'a_fournir'}],
  '/api/tender-references':[],
  '/api/tender-partner-solicitations':[],
  '/api/tender-methodology-notes':[{id:'audit-method',tender_id:tenderId,title:'Organisation de la mission fictive',content:'Texte de recette',status:'redige',sort_order:0}],
  '/api/award-notices':[],
  '/api/me':{system_role:'admin',role:'admin',tenantId,mfaEnrollmentRequired:false,tenants:[{tenantId,name:settings.agencyName,role:'Architecte',systemRole:'admin',isDefault:true,isActive:true}]},
  '/api/billing/status':{plan:'pro',is_expired:false,trial_ends_at:null},
  '/api/settings':settings,
  '/api/projects':[project],
  ['/api/projects/'+projectId+'/full']:{project,milestones:[],invoices:[invoice],ordres_de_service:[],avenants_moe:[],marches_entreprises:[],visas:[historicalVisa],receptions:[],reserves:[],plans:[]},
  '/api/invoices':[invoice],
  '/api/documents':[{id:'audit-document',project_id:projectId,name:'AUDIT-Plan.pdf',category:'Architectural Drawing',phase:'PRO',version:1,file_url:'',uploaded_by:userId,uploaded_at:stamp,indice:'A',doc_statut:'en_cours'}],
  '/api/contrats_moe':[{id:'audit-contract',numero:'AUDIT-C001',type_contrat:'rehabilitation',type_moa:'prive',status:'Signé',project_id:projectId,project_name:project.name,intitule_projet:'Contrat de recette fictif',mode_honoraires:'forfait',montant_honoraires:24000,budget_previsionnel:240000,missions_list:[],cotraitants:[],sous_traitants:[]}],
  '/api/team':[{id:userId,name:'Architecte de recette',email:'audit@example.invalid',role:'admin',system_role:'admin'}],
  '/api/notifications/unread-count':{count:0},
  '/api/messages/unread-count':{count:0},
  '/api/desktop/v1/capabilities':{enabled:false},
  '/api/settings/tenant-deletion':{deletion_requested_at:null},
  '/api/external-storage/status':{connected:false,enabled:false},
};
data['/api/projects/'+projectId+'/planning-chantier']={available:true,planning:{version:1,taches:[{id:'audit-installation',lotId:'',libelle:'Installation du chantier',debut:'2026-12-23',fin:'2026-12-29',avancement:40,source:'manuel'}],hypotheses:[],genereLe:null},entreprises:{}};
const emptyLists=['tasks','meetings','phone-calls','agents','team/join-requests','projects/'+projectId+'/reports','projects/'+projectId+'/observations','projects/'+projectId+'/lots','projects/'+projectId+'/lot-intervenants','milestones','tenders','proposals','contacts','copilot/suggestions','document-folders','project-templates','project_categories','contact-categories','notes_honoraires','visas','receptions','reserves','gpa-reserves','permits','rfis','plans','ordres_de_service','avenants_moe','notifications','messages','projects/'+projectId+'/members','projects/'+projectId+'/phase-history','projects/'+projectId+'/activity','marches-entreprises/'+projectId];
for(const endpoint of emptyLists) data['/api/'+endpoint]=[];
data['/api/tenders']=[tender];
data['/api/tasks']=[auditTask];
data['/api/contacts']=[auditContact];
data['/api/visas']=[historicalVisa];
data['/api/projects/'+projectId+'/visa-suivi']={fiches:[],a_fournir:[]};
data['/api/google-calendar/status']={connected:false,email:null,last_synced_at:null};
data['/api/honoraires-echeances']={echeances:[],projets:[{id:projectId,name:project.name,project_code:project.project_code,reference:null}]};
for(const endpoint of ['stagiaires/presence','mail/accounts','references/custom','feed','conversations','shared/projects','agent-templates','leave_requests'])data['/api/'+endpoint]=[];
data['/api/agents/token-balance']={balance_eur_cents:0};
for(const provider of ['zoho','zoho-books','ragic','odoo','superpdp','chorus-pro']) data['/api/'+provider+'/status']={connected:false};
for(const provider of ['zoho','zoho-books','external-storage']) data['/api/'+provider+'/callback-url']={url:''};
// Campaign 09: fixtures based on the corresponding page types. No secrets,
// actual tenant records, provider calls, uploads or submission of forms.
const auditTenant={id:tenantId,slug:'cabinet-recette',name:settings.agencyName,plan:'pro',trial_ends_at:null,created_at:stamp,user_count:1,project_count:1,owner_email:user.email,owner_name:'Architecte de recette'};
const kbPage={id:'audit-kb-page',parent_id:null,kind:'page',title:'Procédure fictive de recette',icon:null,content:null,position:0,is_favorite:false};
const libraryArticle={id:'audit-article',designation:'Ouvrage fictif de recette',unite:'m²',prix_unitaire:42,code:'AUDIT-01',categorie:null,lot_type:null,description:'Description fictive',notes:null,source:null,date_prix:null,usage_count:0,last_used_at:null,favori:false,origine:'saisie',created_by:userId,created_at:stamp,sfb_code:null,dtu_code:null,corps_etat_code:null,naf_code:null};
const publicCabinet={nom:settings.agencyName,logo:null,adresse:null,email:null,telephone:null};
const publicCommon={operation:project.name,entreprise:'Entreprise fictive',cabinet:publicCabinet,deadline_at:'2027-01-20T12:00:00Z',en_retard:false,instructions:'Documents fictifs — ne pas déposer de pièce.'};
Object.assign(data,{
  '/api/admin/stats':{stats:{total:1,trial:0,starter:0,pro:1,enterprise:0,expired:0,totalRevenue:0}},
  '/api/admin/tenants':[auditTenant],
  ['/api/admin/tenants/'+tenantId]:{...auditTenant,internal_notes:null,members:[{id:userId,name:'Architecte de recette',email:user.email,role:'Architecte',system_role:'admin',created_at:stamp}],recent_projects:[{id:projectId,name:project.name,status:project.status,created_at:stamp}],billing_events:[],audit_log:[]},
  '/api/admin/support/tickets':[],
  ['/api/admin/tenants/'+tenantId+'/backups']:[],
  '/api/agent-alerts':[], '/api/agent-alert-rules':[], '/api/agent-schedules':[],
  '/api/agent-learning-suggestions':[], '/api/agent-conversations':[],
  '/api/kb/tree':[kbPage], ['/api/kb/pages/'+kbPage.id]:kbPage,
  '/api/referentiels':{sfb:[],corpsEtat:[],dtu:[],naf:[],dtuParCorpsEtat:{},corpsEtatParDtu:{}},
  '/api/price-library':[libraryArticle],
  '/api/price-library/repartition':{total:1,clauses:0,parCorpsEtat:{},parDtu:{},parOrigine:{saisie:1}},
  ['/api/price-library/'+libraryArticle.id+'/prix']:{observations:[],stats:{nombre:0,min:null,max:null,mediane:null}},
  '/api/document_templates':[], '/api/support/tickets':[],
  ['/api/profile/'+userId]:{id:userId,name:'Architecte de recette',email:user.email,role:'Architecte',education:[],experience:[],current_projects:[],is_self:true},
  '/api/billing/status':{plan:'pro',is_expired:false,trial_ends_at:null,tenant_name:settings.agencyName,usage:{projects:{used:1,limit:100},users:{used:1,limit:10},documents:{used:1,limit:100},storage:{used:100,limit:10000}},ai_credits:{balance_eur_cents:0,included_monthly_cents:0}},
  '/api/billing/history':[], '/api/billing/credits/packs':[],
  '/api/maf/v1/entries':[], '/api/maf/v1/summary':{intercalaires:{},cotisationTotaleEstimee:0},
  '/api/public/depot/audit-fictif':{...publicCommon,lots:[{id:'audit-lot',lot_number:'01',lot_title:'Gros œuvre'}],pieces:[],depots:[],dce:[],additifs:[]},
  '/api/public/doe/audit-fictif':{...publicCommon,lots:[{id:'audit-lot',libelle:'01 — Gros œuvre'}],statut:'ouvert',pieces:[{key:'plans_execution',label:'Plans conformes à l’exécution',description:'Plans de recette',requise:true,etat:'manquante'}],documents:[],visa:null,limites:{fichier_octets:5000000,depot_octets:10000000,fichiers_max:5,accept:'.pdf',formats:'PDF'}},
  '/api/public/chantier/audit-fictif':{operation:project.name,adresse:'Adresse fictive',permis:null,architecte:settings.agencyName,entreprises:[{lot:'01',intitule:'Gros œuvre',nom:'Entreprise fictive',adresse:[]}],sousTraitants:[]},
});
const projectTabs = [
  ['TACHES','Tâches de l\'affaire'], ['HONOS','Contrat, honoraires et notes d\'honoraires'],
  ['INSPIRATION','Inspirations et planches d’ambiance'], ['DIAG','Diagnostics : rapports de diagnostic et étude de sol'],
  ['CT','Contrôle technique : consultation du bureau de contrôle'], ['CSPS','CSPS : consultation du coordinateur sécurité et protection de la santé'],
  ['PRO','Études de projet : CCTP, DPGF et lots'], ['NOTICES','Notices de l’opération'],
  ['ACT','Assistance pour la passation des contrats de travaux'], ['VISA','Visas'], ['DET','Direction des travaux'],
  ['RDT','Règlement des travaux'], ['AOR','Réception'], ['GPA','Garantie de parfait achèvement'],
  ['DOCS','Documents de l\'affaire'], ['CORRESPONDANCE','Correspondance de l\'affaire'],
] as const;
type Action = {kind:'pro'|'det'|'aor'|'modal'|'settings'|'tender'|'step';label:string;section?:string;title?:string;content?:string;count?:number;exact?:boolean;allowTextFallback?:boolean;keyboard?:boolean;postEndpoint?:string};
type PageScenario = {id:string;path:string;endpoint?:string;marker:string|RegExp;kind:string;tab?:string;action?:Action;public?:boolean;superAdmin?:boolean;mafEnabled?:boolean;expectedPath?:string;expectedStatus?:number;secondaryMarker?:string;standalone?:boolean;overrides?:Record<string,unknown>;errorEndpoint?:string;loadingEndpoint?:string;absentText?:string};
const withinProject=(id:string,tab:string,action:Action):PageScenario=>({
  id,path:'/projects/'+projectId+'?tab='+tab,endpoint:'/api/projects/'+projectId+'/full',
  marker:projectTabs.find(([key])=>key===tab)![1],kind:'tabpanel',tab,action
});
const submodules:PageScenario[]=[
  ...['Lots','DPGF','Estimation','BPU','DQE'].map(label=>withinProject('pro-'+label.toLowerCase(),'PRO',{kind:'pro',label})),
  ...['Observations','Entreprises','OS & situations','Travaux modificatifs','Planning','Photos'].map((label,i)=>withinProject('det-'+['observations','entreprises','os','modifications','planning','photos'][i],'DET',{kind:'det',label})),
  ...[['DOE','doe'],['Réception','pv'],['Plans','plans']].map(([label,section])=>withinProject('aor-'+section,'AOR',{kind:'aor',label,section})),
  withinProject('visa-formulaire-historique','VISA',{kind:'modal',label:'Ajouter un visa',title:'Nouveau visa'}),
  withinProject('visa-nouvelle-fiche','VISA',{kind:'modal',label:'Nouvelle fiche',title:'Nouvelle fiche'}),
  withinProject('det-formulaire-cr','DET',{kind:'modal',label:'Nouveau compte-rendu',title:'Nouveau compte-rendu'}),
  {id:'facture-formulaire',path:'/invoices',endpoint:'/api/invoices',marker:/Factures/i,kind:'heading',action:{kind:'modal',label:'Créer une facture',title:'Nouvelle facture'}},
];
const settingsTabs=[
  ['agents','Agents IA','Agents IA'],['rh','RH','RH — Congés par défaut'],
  ['communication','Communication','Configuration SMTP'],['notifications','Notifications','Archivage automatique des notifications'],
  ['integrations','Intégrations','Marketplace de plugins'],['donnees','Données et RGPD','Archivage'],
  ['stockage','Stockage','Stockage'],['profil','Mon profil','Informations utilisateur'],
] as const;
const tenderListTabs=[
  ['list',"Appels d'offres",tender.title],['proposals','Propositions IA',"Propositions de l'IA"],
  ['selected','Annonces sélectionnées','Annonces sélectionnées'],['watch','Veille RSS','Sources RSS surveillées'],
  ['competition','Veille concurrentielle','La veille concurrentielle par les avis de résultats est réservée au plan Enterprise.'],
] as const;
const tenderDetailTabs=[
  ['apercu','Aperçu'],['documents','Documents'],['partenaires','Partenaires'],['honoraires','Honoraires'],
  ['organigramme','Organigramme'],['references','Références'],['reunions','Réunions'],['methodologie','Note méthodologique'],
] as const;
const administration:PageScenario[]=[
  ...settingsTabs.map(([key,label,content]):PageScenario=>({id:'parametres-'+key,path:'/settings',endpoint:'/api/settings',marker:settings.agencyName,kind:'value',action:{kind:'settings',label,content}})),
  ...tenderListTabs.map(([key,label,content]):PageScenario=>({id:'ao-'+key,path:'/tenders',endpoint:'/api/tenders',marker:/Appels d.offres/i,kind:'heading',action:{kind:'tender',label,content}})),
  ...tenderDetailTabs.map(([key,label]):PageScenario=>({id:'ao-detail-'+key,path:'/tenders/'+tenderId,endpoint:'/api/tenders/'+tenderId,marker:tender.title,kind:'heading',action:{kind:'tender',label,content:key==='documents'?'Attestation fictive':key==='methodologie'?'Organisation de la mission fictive':undefined}})),
];
// The labels below are from the French locale or the page's actual heading.
const transversal:PageScenario[]=[
  {id:'gantt',path:'/gantt',endpoint:'/api/tasks',marker:/Analyse temporelle/i,kind:'heading'},
  {id:'calendrier',path:'/calendar',endpoint:'/api/tasks',marker:'Calendrier',kind:'heading'},
  {id:'kanban',path:'/kanban',endpoint:'/api/tasks',marker:auditTask.title,kind:'text'},
  {id:'plan-charge',path:'/plan-de-charge',endpoint:'/api/tasks',marker:'Plan de charge',kind:'heading'},
  {id:'previsionnel-honoraires',path:'/previsionnel-honoraires',endpoint:'/api/honoraires-echeances',marker:"Prévisionnel d'honoraires",kind:'heading'},
  {id:'contacts',path:'/contacts',endpoint:'/api/contacts',marker:/Entreprise fictive|Camille Recette|Recette Camille/,kind:'text'},
  {id:'equipe',path:'/team',endpoint:'/api/team',marker:'Équipe et RH',kind:'heading'},
  {id:'equipe-conges',path:'/team?tab=conges',endpoint:'/api/team',marker:'Équipe et RH',kind:'heading'},
  {id:'equipe-temps',path:'/team?tab=temps',endpoint:'/api/team',marker:'Équipe et RH',kind:'heading'},
  {id:'equipe-stagiaires',path:'/team?tab=stagiaires',endpoint:'/api/team',marker:'Équipe et RH',kind:'heading'},
  {id:'messagerie-mail',path:'/mailbox',endpoint:'/api/mail/accounts',marker:'Boîte de réception',kind:'heading'},
  {id:'references',path:'/references',endpoint:'/api/references/custom',marker:'Références',kind:'heading'},
  {id:'propositions',path:'/proposals',endpoint:'/api/proposals',marker:'Propositions',kind:'heading'},
  {id:'notifications',path:'/notifications',endpoint:'/api/feed',marker:"Notifications & Flux d'activité",kind:'heading'},
  {id:'messages',path:'/messages',endpoint:'/api/conversations',marker:'Aucune conversation.',kind:'text'},
  {id:'reunions',path:'/reunions',endpoint:'/api/projects',marker:project.name,kind:'text'},
  {id:'partages',path:'/partages',endpoint:'/api/shared/projects',marker:'Affaires partagées avec moi',kind:'heading'},
  {id:'agents',path:'/agents',endpoint:'/api/agents',marker:'Équipe virtuelle',kind:'heading'},
];
// Campaign 09 — specialized screens, admin role, regulatory and anonymous portals.
const specialized:PageScenario[]=[
  {id:'admin-dashboard',path:'/admin',endpoint:'/api/admin/stats',marker:'Super Admin',kind:'heading',superAdmin:true,secondaryMarker:settings.agencyName},
  {id:'admin-cabinet',path:'/admin/tenants/'+tenantId,endpoint:'/api/admin/tenants/'+tenantId,marker:settings.agencyName,kind:'heading',superAdmin:true},
  {id:'admin-support',path:'/admin/support',endpoint:'/api/admin/support/tickets',marker:'Support',kind:'heading',superAdmin:true},
  {id:'admin-acces-refuse',path:'/admin',expectedPath:'/',endpoint:'/api/projects',marker:/Tableau de bord|Dashboard/i,kind:'heading'},
  {id:'agents-alertes',path:'/agents/alertes',endpoint:'/api/agent-alerts',marker:'Alertes et tâches planifiées',kind:'heading'},
  {id:'agents-apprentissage',path:'/agents/apprentissage',endpoint:'/api/agent-learning-suggestions',marker:'Apprentissage des agents',kind:'heading'},
  {id:'agents-historique',path:'/agents/historique',endpoint:'/api/agent-conversations',marker:'Historique des échanges',kind:'heading'},
  {id:'agents-missions',path:'/agents/missions',endpoint:'/api/agent-missions/pending',marker:'Propositions des agents',kind:'heading'},
  {id:'bibliotheque-ouvrages',path:'/specifications',endpoint:'/api/price-library',marker:"Bibliothèque d'ouvrages",kind:'heading',secondaryMarker:libraryArticle.designation},
  {id:'bibliotheque-article',path:'/specifications/'+libraryArticle.id,endpoint:'/api/price-library/'+libraryArticle.id+'/prix',marker:libraryArticle.designation,kind:'heading'},
  {id:'base-donnees',path:'/base-de-donnees',endpoint:'/api/kb/tree',marker:'Base de données du cabinet',kind:'heading',secondaryMarker:kbPage.title},
  {id:'base-donnees-page',path:'/base-de-donnees/'+kbPage.id,endpoint:'/api/kb/pages/'+kbPage.id,marker:kbPage.title,kind:'value'},
  {id:'modeles-projets',path:'/templates',endpoint:'/api/project-templates',marker:'Modèles de projet',kind:'heading'},
  {id:'modeles-documents',path:'/document_templates',endpoint:'/api/document_templates',marker:'Modèles de documents',kind:'heading'},
  {id:'support',path:'/support',endpoint:'/api/me',marker:"Besoin d'aide ?",kind:'heading'},
  {id:'appels',path:'/appels',endpoint:'/api/phone-calls',marker:'Appels téléphoniques',kind:'heading'},
  {id:'ordres-service',path:'/ordres-de-service',endpoint:'/api/ordres_de_service',marker:'Ordres de Service',kind:'heading'},
  {id:'maf-inactive',path:'/maf-declaration',endpoint:'/api/settings',marker:'Plugin MAF non activé',kind:'heading'},
  {id:'maf-active',path:'/maf-declaration',endpoint:'/api/maf/v1/summary',marker:'Déclaration MAF',kind:'heading',mafEnabled:true},
  {id:'superpdp-deconnecte',path:'/superpdp',endpoint:'/api/superpdp/status',marker:'Super PDP non configuré',kind:'heading'},
  {id:'chorus-deconnecte',path:'/chorus-pro',endpoint:'/api/chorus-pro/status',marker:'Chorus Pro non configuré',kind:'heading'},
  {id:'abonnement',path:'/billing',endpoint:'/api/billing/history',marker:'Plan actuel',kind:'heading'},
  {id:'profil',path:'/profile',endpoint:'/api/profile/'+userId,marker:'Architecte de recette',kind:'heading'},
  {id:'inscription',path:'/register',marker:'Créer votre cabinet',kind:'heading',public:true},
  {id:'mot-de-passe-oublie',path:'/forgot-password',marker:'Mot de passe oublié',kind:'heading',public:true},
  {id:'reinitialisation-invalide',path:'/reset-password',marker:'Réinitialiser le mot de passe',kind:'heading',public:true,secondaryMarker:'Ce lien de réinitialisation est invalide ou a expiré.'},
  {id:'depot-offres-public',path:'/depot/audit-fictif',endpoint:'/api/public/depot/audit-fictif',marker:project.name,kind:'heading',public:true,secondaryMarker:'Entreprise fictive'},
  {id:'depot-doe-public',path:'/doe/audit-fictif',endpoint:'/api/public/doe/audit-fictif',marker:project.name,kind:'heading',public:true,secondaryMarker:'Plans conformes à l’exécution'},
  {id:'chantier-public',path:'/chantier/audit-fictif',endpoint:'/api/public/chantier/audit-fictif',marker:project.name,kind:'heading',public:true,secondaryMarker:'Entreprise fictive'},
  {id:'depot-offres-invalide',path:'/depot/audit-expired',endpoint:'/api/public/depot/audit-expired',expectedStatus:404,marker:'Espace de dépôt indisponible',kind:'heading',public:true,secondaryMarker:'Lien fictif expiré'},
  {id:'depot-doe-invalide',path:'/doe/audit-expired',endpoint:'/api/public/doe/audit-expired',expectedStatus:404,marker:'Espace de dépôt indisponible',kind:'heading',public:true,secondaryMarker:'Lien fictif expiré'},
];

 // Campaign 10 — transient UI states, read-only first-run flows, and form opening.
 // All scenario overrides are isolated by a new browser context per test.
const peerId='00000000-0000-4000-8000-000000000005';
const agentId='00000000-0000-4000-8000-000000000006';
const auditAgent={id:agentId,tenant_id:tenantId,slug:'audit-agent',name:'Agent de recette fictif',role_title:'Assistant fictif',avatar_initials:'AR',avatar_color:'blue',tone:'professional',directives:'Consignes fictives',context_scopes:[],action_scopes:[],web_fetch_enabled:false,mail_enabled:false,mail_send_enabled:false,mail_attachments_enabled:false,geo_enabled:false,docs_read_enabled:false,docs_write_enabled:false,delegate_enabled:false,notify_users_enabled:false,web_search_enabled:false,knowledge_enabled:false,learning_enabled:false,is_active:true,is_system_template:false,created_at:stamp};
const agencyStatus={hasTenant:true,pendingRequest:null};
const importStatus={status:'running',tablesDone:2,tablesTotal:5,currentTable:'projects',rowsDone:5,filesDone:0,error:null,warnings:[]};
const formStates:PageScenario[]=[
  {id:'modal-affaire',path:'/projects',endpoint:'/api/projects',marker:project.name,kind:'text',action:{kind:'modal',label:'Ajouter un projet',title:'Nom du projet'}},
  {id:'modal-domaines',path:'/projects',endpoint:'/api/projects',marker:project.name,kind:'text',action:{kind:'modal',label:'Domaines',title:'Gérer les Domaines de Projet'}},
  {id:'modal-proposition',path:'/proposals',endpoint:'/api/proposals',marker:'Propositions',kind:'heading',action:{kind:'modal',label:'Créer une proposition',title:'Nouvelle proposition'}},
  {id:'modal-ao',path:'/tenders',endpoint:'/api/tenders',marker:/Appels d.offres/i,kind:'heading',action:{kind:'modal',label:'Créer une offre',title:'Créer une offre'}},
  {id:'modal-contact',path:'/contacts',endpoint:'/api/contacts',marker:/Entreprise fictive|Camille Recette|Recette Camille/,kind:'text',action:{kind:'modal',label:'Ajouter un contact',title:'Ajouter un contact',allowTextFallback:true}},
  {id:'modal-os',path:'/ordres-de-service',endpoint:'/api/ordres_de_service',marker:'Ordres de Service',kind:'heading',action:{kind:'modal',label:'Nouvel OS',title:'Nouvel Ordre de Service'},overrides:{'/api/ordres_de_service/next-number':{next:'001'}}},
  {id:'modal-appel',path:'/appels',endpoint:'/api/phone-calls',marker:'Appels téléphoniques',kind:'heading',action:{kind:'modal',label:'Nouvel appel',title:'Nouvel appel'}},
  {id:'modal-modele-document',path:'/document_templates',endpoint:'/api/document_templates',marker:'Modèles de documents',kind:'heading',action:{kind:'modal',label:'Nouveau modèle',title:'Nouveau modèle'}},
  {id:'modal-modele-projet',path:'/templates',endpoint:'/api/project-templates',marker:'Modèles de projet',kind:'heading',action:{kind:'modal',label:'Ajouter un modèle',title:'Nouveau modèle'}},
  {id:'modal-modele-depuis-affaire',path:'/templates',endpoint:'/api/project-templates',marker:'Modèles de projet',kind:'heading',action:{kind:'modal',label:'Depuis une affaire',title:'Créer un modèle depuis une affaire'}},
  {id:'modal-modeles-demarrage',path:'/templates',endpoint:'/api/project-templates',marker:'Modèles de projet',kind:'heading',action:{kind:'modal',label:'Modèles de démarrage',title:'Modèles de démarrage'},overrides:{'/api/project-templates/catalog':[]}},
  {id:'support-nouveau-ticket',path:'/support',endpoint:'/api/me',marker:"Besoin d'aide ?",kind:'heading',action:{kind:'step',label:'Créer un ticket',title:'Nouveau ticket'}},
  ...['Votre cabinet','Numérotation des documents','Modèles par défaut','Logo de votre cabinet','Votre photo de profil','Inviter votre équipe'].map((title,i):PageScenario=>({id:'onboarding-etape-'+(i+1),path:'/onboarding',endpoint:'/api/settings',marker:'Bienvenue sur ArchiOffice',kind:'heading',standalone:true, ...(i===0?{secondaryMarker:title}:{action:{kind:'step',label:'Passer cette étape',count:i,title}})})),
  {id:'cabinet-choix',path:'/agency-setup?add=1',endpoint:'/api/agency-setup/status',marker:'Ajouter un cabinet',kind:'heading',standalone:true,secondaryMarker:'Créer mon agence',overrides:{'/api/agency-setup/status':agencyStatus}},
  {id:'cabinet-creation',path:'/agency-setup?add=1',endpoint:'/api/agency-setup/status',marker:'Ajouter un cabinet',kind:'heading',standalone:true,action:{kind:'step',label:'Créer mon agence',exact:false,content:'Nom du cabinet *'},overrides:{'/api/agency-setup/status':agencyStatus}},
  {id:'cabinet-rejoindre',path:'/agency-setup?add=1',endpoint:'/api/agency-setup/status',marker:'Ajouter un cabinet',kind:'heading',standalone:true,action:{kind:'step',label:'Rejoindre une agence existante',exact:false,content:'Rechercher votre agence'},overrides:{'/api/agency-setup/status':agencyStatus}},
  {id:'cabinet-demande-en-attente',path:'/agency-setup?add=1',endpoint:'/api/agency-setup/status',marker:'Demande envoyée',kind:'heading',standalone:true,overrides:{'/api/agency-setup/status':{...agencyStatus,pendingRequest:{id:'audit-request',tenantName:'Cabinet fictif',createdAt:stamp}}}},
  {id:'import-cloud-en-cours',path:'/cloud-import-progress?jobId=audit-running',endpoint:'/api/auth/cloud-link-import/audit-running',marker:/Import de vos données/i,kind:'heading',standalone:true,secondaryMarker:'projects',overrides:{'/api/auth/cloud-link-import/audit-running':importStatus}},
  {id:'import-cloud-erreur',path:'/cloud-import-progress?jobId=audit-error',endpoint:'/api/auth/cloud-link-import/audit-error',marker:/Import de vos données/i,kind:'heading',standalone:true,secondaryMarker:'Échec d’import fictif',overrides:{'/api/auth/cloud-link-import/audit-error':{...importStatus,status:'error',error:'Échec d’import fictif'}}},
  {id:'partage-android-vide',path:'/share-target',marker:'Ajouter à ArchiOffice',kind:'heading',secondaryMarker:'Aucun partage Android en attente.'},
  {id:'partage-android-erreur',path:'/share-target?shareError=1',marker:'Ajouter à ArchiOffice',kind:'heading',secondaryMarker:'Android n’a pas pu transmettre ce partage à ArchiOffice.'},
  {id:'partage-android-manquant',path:'/share-target?shareId=audit-missing',marker:'Ajouter à ArchiOffice',kind:'heading',secondaryMarker:'Ce partage n’est plus disponible.'},
  {id:'mcp-demande-invalide',path:'/mcp/authorize',marker:'Connecter ArchiOffice à Gemini',kind:'heading',secondaryMarker:'Demande de connexion invalide'},
  {id:'mcp-consentement',path:'/mcp/authorize?client_id=audit-client&redirect_uri=https%3A%2F%2Fexample.invalid%2Fcallback&code_challenge=audit-non-secret&code_challenge_method=S256',marker:'Connecter ArchiOffice à Gemini',kind:'heading',secondaryMarker:'Jamais : suppression, envoi de mail, validation de facture'},
  {id:'profil-collaborateur',path:'/profile/'+peerId,endpoint:'/api/profile/'+peerId,marker:'Collaborateur de recette',kind:'heading',overrides:{['/api/profile/'+peerId]:{id:peerId,name:'Collaborateur de recette',email:'collaborateur@example.invalid',role:'Architecte',education:[],experience:[],current_projects:[],is_self:false}}},
  {id:'agent-configuration',path:'/agents/'+agentId+'/edit',endpoint:'/api/agents',marker:"Configurer l'agent",kind:'heading',overrides:{'/api/agents':[auditAgent]}},
  {id:'agent-conversation',path:'/agents/'+agentId+'/chat',endpoint:'/api/agents/'+agentId+'/conversation',marker:'Réponse fictive de recette',kind:'text',overrides:{'/api/agents':[auditAgent],['/api/agents/'+agentId+'/conversation']:{messages:[{id:'audit-message',conversation_id:'audit-conversation',tenant_id:tenantId,role:'assistant',content:'Réponse fictive de recette',created_at:stamp}]}}},
  {id:'chorus-connecte-vide',path:'/chorus-pro',endpoint:'/api/chorus-pro/invoices',marker:'Portail Chorus Pro',kind:'heading',secondaryMarker:'Aucune facture envoyée via Chorus Pro',overrides:{'/api/chorus-pro/status':{connected:true},'/api/chorus-pro/invoices':[],'/api/chorus-pro/situations':[]}},
  {id:'superpdp-connecte-vide',path:'/superpdp',endpoint:'/api/superpdp/invoices',marker:'Portail Super PDP',kind:'heading',secondaryMarker:'Aucune facture envoyée via Super PDP',overrides:{'/api/superpdp/status':{connected:true},'/api/superpdp/invoices':{data:[]},'/api/superpdp/situations':[]}},
  {id:'invite-redirection',path:'/projects',expectedPath:'/partages',endpoint:'/api/shared/projects',marker:'Affaires partagées avec moi',kind:'heading',overrides:{'/api/me':{...(data['/api/me'] as object),system_role:'guest',role:'guest',tenants:[{tenantId,name:settings.agencyName,role:'Invité',systemRole:'guest',isDefault:true,isActive:true}]}}},
  {id:'anonyme-redirection',path:'/projects',expectedPath:'/login',marker:/Bienvenue|Connexion|Welcome/i,kind:'heading',public:true},
  {id:'confidentialite',path:'/privacy',marker:/Politique de Confidentialité|Privacy Policy/i,kind:'heading',public:true},
  {id:'conditions-utilisation',path:'/terms',marker:/Conditions d.Utilisation|Terms of Use/i,kind:'heading',public:true},
  {id:'google-callback-erreur',path:'/auth/google/callback?error=access_denied',marker:'Google a renvoyé une erreur',kind:'text',public:true},
  {id:'affaires-chargement',path:'/projects',loadingEndpoint:'/api/projects',marker:'Projets',kind:'skeleton',absentText:project.name},
  {id:'affaires-erreur-api',path:'/projects',endpoint:'/api/projects',expectedStatus:503,errorEndpoint:'/api/projects',marker:'Impossible de charger les données',kind:'text',secondaryMarker:'Réessayer'},
  {id:'affaires-vide',path:'/projects',endpoint:'/api/projects',marker:/Projets|Affaires/i,kind:'heading',overrides:{'/api/projects':[]},absentText:project.name},
];


const denseProjects=Array.from({length:36},(_,index)=>({...project,
  id:'audit-dense-'+index,project_code:'AUDIT-D'+String(index+1).padStart(3,'0'),
  name:index===0?'Réhabilitation fictive du groupe scolaire — mise en accessibilité, désamiantage et rénovation énergétique en site occupé':'Affaire fictive '+(index+1)}));
const campaign11:PageScenario[]=[
  {id:'ao-competition-enterprise',path:'/tenders',endpoint:'/api/tenders',marker:/Appels d.offres/i,kind:'heading',
    action:{kind:'tender',label:'Veille concurrentielle',content:'Aucun avis pour le moment.',postEndpoint:'/api/award-notices/stats'},
    overrides:{'/api/billing/status':{...(data['/api/billing/status'] as object),plan:'enterprise'},'/api/award-notices/stats':{totals:{notices:0,withGroup:0,averageOffers:null,smeShare:null,averageTechnicalWeight:null},coverage:null,byYear:[],topWinners:[],topBuyers:[],byCategory:[],byDepartment:[],byCity:[],betByRole:{},links:[]}}},
  {id:'ao-clavier-veille',path:'/tenders',endpoint:'/api/tenders',marker:/Appels d.offres/i,kind:'heading',
    action:{kind:'tender',label:'Veille concurrentielle',content:'La veille concurrentielle par les avis de résultats est réservée au plan Enterprise.',keyboard:true}},
  {id:'affaires-denses',path:'/projects',endpoint:'/api/projects',marker:denseProjects[0].name,kind:'text',overrides:{'/api/projects':denseProjects}},
];

const pages:PageScenario[]=[
  {id:'dashboard',path:'/',endpoint:'/api/projects',marker:/Tableau de bord|Dashboard/i,kind:'heading'},
  {id:'affaires',path:'/projects',endpoint:'/api/projects',marker:project.name,kind:'text'},
  {id:'fiche-affaire',path:'/projects/'+projectId,endpoint:'/api/projects/'+projectId+'/full',marker:project.name,kind:'heading'},
  {id:'ged',path:'/documents',endpoint:'/api/documents',marker:'AUDIT-Plan.pdf',kind:'text'},
  {id:'factures',path:'/invoices',endpoint:'/api/invoices',marker:'AUDIT-F001',kind:'text'},
  {id:'contrats',path:'/contrats',endpoint:'/api/contrats_moe',marker:'AUDIT-C001',kind:'text'},
  {id:'parametres',path:'/settings',endpoint:'/api/settings',marker:settings.agencyName,kind:'value'},
  ...projectTabs.map(([tab,marker])=>({id:'affaire-'+tab.toLowerCase(),path:'/projects/'+projectId+'?tab='+tab,endpoint:'/api/projects/'+projectId+'/full',marker,kind:'tabpanel',tab})),
  ...submodules,
  ...administration,
  ...transversal,
  ...specialized,
  ...formStates,
  ...campaign11,
];
const sizes=[{id:'desktop',width:1440,height:900},{id:'tablet',width:1024,height:768},{id:'mobile',width:390,height:844}];
const b64=(value:unknown)=>Buffer.from(JSON.stringify(value)).toString('base64url');

for(const scenario of pages) for(const size of sizes) for(const theme of ['light','dark'] as const) {
  test(`route réelle ${scenario.id} ${size.id} ${theme}`,async({browser,baseURL},info)=>{
    test.skip(info.project.name!=='desktop-chromium','Matrice dédiée');
    test.setTimeout(60_000);
    if(!baseURL)throw new Error('URL locale requise');
    const base=new URL(baseURL);
    if(base.protocol!=='http:'||!['localhost','127.0.0.1'].includes(base.hostname))throw new Error('URL externe interdite');
    const authOrigin='https://placeholder.supabase.co';
    const exp=Math.floor(Date.now()/1000)+3600;
    const token=[b64({alg:'HS256',typ:'JWT'}),b64({sub:userId,aud:'authenticated',role:'authenticated',aal:'aal1',exp,iat:exp-3600,amr:[{method:'password',timestamp:exp-3600}]}),'fixture-not-a-valid-signature'].join('.');
    const session={access_token:token,refresh_token:'fixture-refresh-not-a-secret',expires_in:3600,expires_at:exp,token_type:'bearer',user};
    const context=await browser.newContext({baseURL,viewport:{width:size.width,height:size.height},deviceScaleFactor:1,
      hasTouch:size.id!=='desktop',isMobile:size.id==='mobile',locale:'fr-FR',timezoneId:'Europe/Paris',
      colorScheme:theme,reducedMotion:'reduce',serviceWorkers:'block'});
    const missing=new Set<string>(),blocked=new Set<string>(),errors:string[]=[];
    let releaseLoading:()=>void=()=>{};
    const loadingGate=new Promise<void>(resolve=>{releaseLoading=resolve;});
    let usedTextFallback=false;
    let loadingRequested=false;
    try{
      await context.routeWebSocket('**/*',ws=>ws.close());
      await context.route('**/*',async route=>{
        const req=route.request(),u=new URL(req.url());
        if(!scenario.public&&u.origin===authOrigin&&u.pathname==='/auth/v1/user'&&req.method()==='GET')return route.fulfill({json:user,headers:{'access-control-allow-origin':base.origin}});
        if(!scenario.public&&u.origin===authOrigin&&u.pathname==='/auth/v1/user'&&req.method()==='OPTIONS')return route.fulfill({status:204,headers:{'access-control-allow-origin':base.origin,'access-control-allow-methods':'GET, OPTIONS','access-control-allow-headers':'*'}});
        if(u.origin!==base.origin){blocked.add(u.origin);return route.abort();}
        if(!['GET','HEAD'].includes(req.method())){blocked.add(req.method()+' '+u.pathname);return route.fulfill({status:403,json:{error:'Écriture interdite dans la recette'}});}
        if(u.pathname.startsWith('/api/')){
          if(scenario.public&&!u.pathname.startsWith('/api/public/')&&u.pathname!=='/api/health'){
            blocked.add('Anonymous GET '+u.pathname);
            return route.fulfill({status:401,json:{error:'Authentification requise'}});
          }
          if(u.pathname==='/api/me'&&scenario.superAdmin)return route.fulfill({json:{...(data['/api/me'] as object),isSuperAdmin:true}});
          if(u.pathname==='/api/admin/is-admin'&&scenario.superAdmin)return route.fulfill({json:{isAdmin:true}});
          if(u.pathname.startsWith('/api/admin/')&&!scenario.superAdmin&&u.pathname!=='/api/admin/is-admin'){
            blocked.add('Unauthorized admin GET '+u.pathname);
            return route.fulfill({status:403,json:{error:'Accès administrateur interdit dans la recette'}});
          }
          if(u.pathname==='/api/settings'&&scenario.mafEnabled)return route.fulfill({json:{...settings,maf_enabled:true,maf_taux_contrat_permil:0}});
          if(u.pathname==='/api/public/depot/audit-expired'||u.pathname==='/api/public/doe/audit-expired')return route.fulfill({status:404,json:{error:'Lien fictif expiré'}});

          if(u.pathname===scenario.errorEndpoint)return route.fulfill({status:503,json:{error:'Erreur fictive de chargement'}});
          if(u.pathname===scenario.loadingEndpoint){loadingRequested=true;await loadingGate;}
          if(scenario.overrides&&Object.hasOwn(scenario.overrides,u.pathname))return route.fulfill({json:scenario.overrides[u.pathname]});
          if(u.pathname==='/api/tender-rss-matches'&&u.searchParams.has('page'))return route.fulfill({json:{items:[],total:0}});
          if(Object.hasOwn(data,u.pathname))return route.fulfill({json:data[u.pathname]});
          // No invented data shape for unverified API contracts: record missing.
          if(u.pathname==='/api/projects/'+projectId+'/dpgf'||u.pathname==='/api/projects/'+projectId+'/bpu')return route.fulfill({status:404,json:{error:'Document non créé dans le cabinet fictif'}});
          missing.add(u.pathname);
          return route.fulfill({status:501,json:{error:'API sans fixture : '+u.pathname}});
        }
        return route.continue();
      });
      await context.addInitScript(({origin,session,theme,anonymous})=>{
        if(location.origin!==origin)return;
        if(!anonymous)localStorage.setItem('sb-placeholder-auth-token',JSON.stringify(session));
        localStorage.setItem('vite-ui-theme',theme);
        localStorage.setItem('i18nextLng','fr');
      },{origin:base.origin,session,theme,anonymous:!!scenario.public});
      const page=await context.newPage();
      page.on('pageerror',err=>errors.push(err.message));
      let ready=false;
      try{
        if(scenario.endpoint){
          const response=page.waitForResponse(r=>new URL(r.url()).pathname===scenario.endpoint&&r.request().method()==='GET'&&(scenario.expectedStatus?r.status()===scenario.expectedStatus:r.ok()),{timeout:30000});
          await Promise.all([response,page.goto(scenario.path,{waitUntil:'domcontentloaded'})]);
        }else await page.goto(scenario.path,{waitUntil:'domcontentloaded'});
        await expect.poll(()=>new URL(page.url()).pathname).toBe(new URL(scenario.expectedPath??scenario.path,base.origin).pathname);
        if(scenario.tab) await expect.poll(()=>new URL(page.url()).searchParams.get('tab')).toBe(scenario.tab);
        if(scenario.id.startsWith('equipe-'))await expect.poll(()=>new URL(page.url()).searchParams.get('tab')).toBe(new URL(scenario.path,base.origin).searchParams.get('tab'));
        // Select the application shell, not a nested workspace landmark (Notices).
        const main=scenario.public||scenario.standalone?page.locator('body'):page.locator('main:not(main main)');
        await expect(main).toBeVisible({timeout:30000});
        if(scenario.id==='factures'){
          const row=main.getByText('AUDIT-F001',{exact:true}).filter({visible:true});
          if(!await row.count()) {
            await main.getByRole('row').filter({hasText:project.name}).filter({visible:true}).first().click();
          }
          await expect(row.first()).toBeVisible({timeout:15000});
        }else if((scenario.id==='dashboard'||scenario.id==='admin-acces-refuse')&&size.id==='mobile'){
          await expect(main.getByText(/Bonjour Architecte/i).filter({visible:true}).first()).toBeVisible({timeout:15000});
        }else if(scenario.id==='fiche-affaire'){
          await expect(main.getByRole('tabpanel').getByText(project.name,{exact:true}).filter({visible:true}).first()).toBeVisible({timeout:15000});
        }else if(scenario.kind==='skeleton'){
          await expect.poll(()=>loadingRequested).toBe(true);
          await expect(main.locator('.animate-pulse.h-44').filter({visible:true}).first()).toBeVisible({timeout:15000});
        }else if(scenario.kind==='tabpanel'){
          const panel=main.getByRole('tabpanel',{name:scenario.marker,exact:true});
          await expect(panel).toBeVisible({timeout:15000});
          await expect(panel).not.toBeEmpty();
        }else if(scenario.kind==='value'){
          await expect(main.locator('input[value='+JSON.stringify(scenario.marker)+']').filter({visible:true}).first()).toBeVisible({timeout:15000});
        }else{
          const marker=scenario.kind==='heading'?main.getByRole('heading',{name:scenario.marker}):main.getByText(scenario.marker,{exact:false});
          await expect(marker.filter({visible:true}).first()).toBeVisible({timeout:15000});
        }
        if(scenario.secondaryMarker)await expect(main.getByText(scenario.secondaryMarker,{exact:false}).filter({visible:true}).first()).toBeVisible({timeout:15000});
        const action=scenario.action;
        if(action?.kind==='pro'){
          const tab=main.getByRole('tablist',{name:'Documents PRO'}).getByRole('tab',{name:action.label,exact:true});
          await tab.click();
          await expect(tab).toHaveAttribute('aria-selected','true');
        }
        if(action?.kind==='det'){
          const bar=main.getByRole('tablist',{name:'Sections du chantier'});
          const tab=bar.getByRole('tab',{name:action.label,exact:true});
          if(!await tab.count()){
            await bar.getByRole('tab',{name:/Plus|Autres sections du chantier/}).click();
            const sheet=page.getByRole('dialog',{name:'Autres sections du chantier'});
            await expect(sheet).toBeVisible();
            await sheet.getByRole('button',{name:action.label,exact:true}).click();
          }else await tab.click();
          await expect(bar.getByRole('tab',{name:action.label,exact:true})).toHaveAttribute('aria-selected','true');
          if(action.label==='Planning')await expect(main.getByText('Installation du chantier',{exact:false}).filter({visible:true}).first()).toBeVisible();
          if(action.label==='Photos')await expect(main.getByText('Aucune photo pour ce projet.')).toBeVisible();
        }
        if(action?.kind==='aor'){
          const nav=main.getByRole('navigation',{name:'Sections de la réception'});
          await nav.getByRole('button',{name:new RegExp('^'+action.label)}).click();
          await expect(main.locator('#aor-'+action.section)).toBeVisible();
        }
        if(action?.kind==='settings'){
          const control=main.locator('nav').getByRole('button',{name:action.label,exact:true});
          await control.click();
          await expect(control).toHaveClass(/bg-\[var\(--tblr-primary-lt\)\]/);
          if(action.content)await expect(main.getByRole('heading',{name:action.content,exact:true}).filter({visible:true}).first()).toBeVisible({timeout:15000});
        }
        if(action?.kind==='tender'){
          const label=new RegExp('^'+action.label+'(?:\\s+\\d+)?$','i');
          // CI checks the PR merge commit. Main migrated the AO list to
          // UnderlineTabs, with role=tab and aria-selected, while the audit
          // branch still has the old buttons. Assert the real selected state
          // of either implementation without changing production.
          const bar=main.getByRole('tablist',{name:"Appels d'offres"});
          const modern=scenario.id.startsWith('ao-')&&!scenario.id.startsWith('ao-detail-')&&await bar.count()>0;
          const control=modern
            ?bar.getByRole('tab',{name:label}).filter({visible:true}).first()
            :main.getByRole('button',{name:label}).filter({visible:true}).first();
          await expect(control).toBeVisible({timeout:15000});
          const response=action.postEndpoint?page.waitForResponse(r=>new URL(r.url()).pathname===action.postEndpoint&&r.request().method()==='GET'&&r.ok(),{timeout:15000}):null;
          if(action.keyboard){
            await expect(bar).toBeVisible();
            const active=bar.getByRole('tab',{selected:true});
            await active.focus();
            await active.press('End');
            await expect(control).toBeFocused();
          }else await control.click({timeout:15000});
          if(response)await response;
          if(modern)await expect(control).toHaveAttribute('aria-selected','true');
          else await expect.poll(()=>control.evaluate(el=>(el as HTMLElement).style.borderColor)).toBe('var(--tblr-primary)');
          if(action.content)await expect(main.getByText(action.content,{exact:false}).filter({visible:true}).first()).toBeVisible({timeout:15000});
        }
        if(scenario.absentText)await expect(main.getByText(scenario.absentText,{exact:true}).filter({visible:true})).toHaveCount(0);
        if(action?.kind==='modal'||action?.kind==='step'){
          for(let index=0;index<(action.count??1);index++){
            const byRole=main.getByRole('button',{name:action.label,exact:action.exact??true}).filter({visible:true}).first();
            let control=byRole;
            // Keep the inaccessible icon-only mobile action observable rather
            // than silently treating a fallback selector as accessible.
            if(action.allowTextFallback&&await byRole.count()===0){
              control=main.locator('button').filter({hasText:action.label}).filter({visible:true}).first();
              usedTextFallback=true;
            }
            await control.click({timeout:15000});
          }
          if(action.title)await expect(page.getByRole('heading',{name:action.title,exact:true}).filter({visible:true}).first()).toBeVisible({timeout:15000});
          if(action.content)await expect(page.getByText(action.content,{exact:false}).filter({visible:true}).first()).toBeVisible({timeout:15000});
        }
        if(scenario.id==='admin-acces-refuse')expect([...blocked].filter(x=>x.startsWith('Unauthorized admin GET'))).toEqual([]);
        await expect(page.locator('html')).toHaveClass(new RegExp(theme));
        ready=true;
        await page.evaluate(()=>document.fonts.ready);
        await info.attach('capture-route',{body:await page.screenshot({fullPage:true,animations:'disabled',caret:'hide'}),contentType:'image/png'});
        if(process.env.ARCHIOFFICE_AXE_SCRIPT){
          await page.addScriptTag({path:process.env.ARCHIOFFICE_AXE_SCRIPT});
          const axe=await page.evaluate(async()=>{
            const engine=(window as unknown as {axe:{run:(context:Document,options:object)=>Promise<unknown>}}).axe;
            return engine.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22a','wcag22aa']}});
          });
          await info.attach('axe-route',{body:JSON.stringify(axe),contentType:'application/json'});
        }
        if(scenario.action?.kind==='modal'){
          const focus=await page.evaluate(()=>{
            const el=document.activeElement;
            const dialogs=Array.from(document.querySelectorAll('[role=dialog],[role=alertdialog]')).filter(e=>e.getClientRects().length>0);
            return {semanticDialogs:dialogs.length,focusInside:dialogs.some(d=>d.contains(el)),activeTag:el?.tagName,activeName:el?.getAttribute('aria-label')||el?.textContent?.trim().slice(0,100)};
          });
          const tabSequence: {tag?:string;label?:string;insideDialog:boolean}[]=[];
          for(let i=0;i<8;i++){
            await page.keyboard.press('Tab');
            tabSequence.push(await page.evaluate(()=>{
              const el=document.activeElement;
              return {tag:el?.tagName,label:el?.getAttribute('aria-label')||el?.textContent?.trim().slice(0,100),insideDialog:!!el?.closest('[role=dialog],[role=alertdialog]')};
            }));
          }
          await page.keyboard.press('Escape');
          const heading=page.getByRole('heading',{name:scenario.action.title,exact:true}).filter({visible:true});
          // Allow the closing transition to settle. This is diagnostic, not a
          // blanket failure for modals with a legitimate dirty confirmation.
          await heading.first().waitFor({state:'hidden',timeout:1200}).catch(()=>{});
          const afterEscape=await heading.count();
          const focusAfterEscape=await page.evaluate(()=>({tag:document.activeElement?.tagName,name:document.activeElement?.getAttribute('aria-label')||document.activeElement?.textContent?.trim().slice(0,100)}));
          await info.attach('modal-focus-diagnostic',{body:JSON.stringify({initial:focus,tabSequence,headingVisibleAfterEscape:afterEscape,focusAfterEscape},null,2),contentType:'application/json'});
        }
        expect(errors).toEqual([]);
      }finally{
        const metrics=await page.evaluate(()=>({width:innerWidth,documentWidth:document.documentElement.scrollWidth,
          clippedHeadings:Array.from(document.querySelectorAll('main h1,main h2,main h3')).flatMap(el=>{
            const r=el.getBoundingClientRect();if(!r.width||!r.height)return [];
            let left=Math.max(0,r.left),right=Math.min(innerWidth,r.right);
            for(let p=el.parentElement;p;p=p.parentElement){
              if(['hidden','clip','auto','scroll'].includes(getComputedStyle(p).overflowX)){
                const box=p.getBoundingClientRect();left=Math.max(left,box.left);right=Math.min(right,box.right);
              }
            }
            const visible=Math.max(0,right-left);
            return visible+2<r.width?[{text:el.textContent?.trim().slice(0,100),width:Math.round(r.width),visible:Math.round(visible)}]:[];
          })})).catch(()=>null);
        const visibleControls=ready?undefined:await page.locator('button:visible').evaluateAll(nodes=>nodes.slice(0,100).map(e=>({text:e.textContent?.trim().slice(0,160),name:e.getAttribute('aria-label'),role:e.getAttribute('role')}))).catch(()=>[]);
        await info.attach('route-diagnostic',{body:JSON.stringify({scenario:scenario.id,theme,size:size.id,ready,coverage:ready?(missing.size?'partial-api':'rendered'):'failed',url:page.url(),missingApi:[...missing],blocked:[...blocked],errors,metrics,visibleControls,usedTextFallback,loadingRequested},null,2),contentType:'application/json'});
      }
    }finally{releaseLoading();await context.close();}
  });
}
