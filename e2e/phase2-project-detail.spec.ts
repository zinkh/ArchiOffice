import { test, expect, type Locator, type Page, type TestInfo } from '@playwright/test';

const id = 'affaire-fictive';
const uid = '00000000-0000-4000-8000-000000000001';
const name = 'Réhabilitation du groupe scolaire et extension du restaurant';
const teams = [{ id: uid, name: 'Architecte fictif', email: 'architecte@example.invalid', system_role: 'admin' }];
const lots = [
  { id: 'lot-go', project_id: id, lot_number: '01', lot_title: 'Gros œuvre', contact_name: 'Entreprise A' },
  { id: 'lot-elec', project_id: id, lot_number: '02', lot_title: 'Électricité', contact_name: 'Entreprise B' },
];
const project = { id, name, project_code: '2600', client: 'Commune fictive', status: 'In Progress',
  budget: 1200000, construction_cost: 1200000, remuneration: 90000, surface: 1450, progression: 50,
  part_interet: 100, is_chantier: true, is_complete_mission: true, is_public_client: true,
  start_date: '2026-03-01', end_date: '2027-06-30', description: 'Réhabilitation et extension – données de recette.',
  project_manager: uid, lots_list: lots, stakeholders_list: [], cotraitants_list: [], categories_list: [],
};
const missions = [{ id:'pro',name:'PRO',pct:30 },{ id:'act',name:'ACT',pct:10 },{ id:'det',name:'DET',pct:45 },{ id:'aor',name:'AOR',pct:15 }].map(m=>({...m,incluse:true}));
const milestones = missions.map((m,i)=>({id:'jalon-'+i,project_id:id,title:m.name,due_date:['2026-08-15','2026-10-15','2027-05-30','2027-06-30'][i],completed:i<2,duration_days:30}));
const contract = {id:'contrat-fictif',project_id:id,numero:'MOE-2600',intitule_projet:name,status:'Signé',type_contrat:'rehabilitation',
  mode_honoraires:'forfait',montant_honoraires:90000,budget_previsionnel:1200000,missions_list:missions,cotraitants:[]};
const invoices = [{id:'facture-fictive',invoice_number:'FA-2026-001',project_id:id,project_name:name,amount:27000,tax_amount:5400,total_amount:32400,vat_rate:20,status:'Paid',
  invoice_type:'standard',issue_date:'2026-08-15',due_date:'2026-09-15',paid_date:'2026-09-10',mission_id:'pro',mission_name:'PRO',description:'Mission PRO'}];
const auditNote = {id:'note-fictive',project_id:id,contrat_id:contract.id,numero:'NH-FA-TEST',date:'2026-12-30',
  objet:'Études et coordination du groupe scolaire — acompte de décembre',status:'Brouillon',tva_rate:20,montant_ht:2700,montant_ttc:3240,
  phases:[{phase_id:'pro',phase_name:'PRO',avancement_pct:10,montant_phase:2700,part_pct:100}],cotraitants_facturation:[],sous_traitants_facturation:[],notes:'',invoice_id:null};
const full = {project,milestones,invoices,ordres_de_service:[],avenants_moe:[],marches_entreprises:[],visas:[],receptions:[],reserves:[],plans:[]};
const report = {id:'cr-fictif',project_id:id,report_number:8,date:'2026-12-17',nextMeeting:'2027-01-07',statut:'brouillon',meteo:'Couvert',temperature:5,
  effectif_total:6,heure_convocation:'09:00',
  attendance:[{name:'Entreprise A',role:'Gros œuvre',status:'P',present:true},{name:'Entreprise B',role:'Électricité',status:'AE',present:false,excused:true}],
  lot_tracking:[{lot_id:'lot-go',effectif:6,retard_semaine:3,lieu:'Salle de réunion',heure:'09:30',convoque_reunion_suivante:true,
    penalites:[{id:'penalite-test',type:'retard_execution',jours:1,montant_jour:100}]},{lot_id:'lot-elec',effectif:0,retard_semaine:0}],
  meetingNotes:'Vérifier la coordination des entreprises.'};
const reportOlder = {...report,id:'cr-fictif-ancien',report_number:7,date:'2026-12-10',statut:'diffuse',
  lot_tracking:[{lot_id:'lot-go',effectif:4,retard_semaine:2}]};
// Jeu local de réception : deux réserves, un PV général et un PV d'OPR public.
const reception = {id:'pv-general',project_id:id,reference_pv:'PV-RECETTE-01',date:'2026-12-17',type:'provisoire',
  has_reserves:true,reserves_count:2,lieu:'Groupe scolaire',date_limite_levee:'2027-01-15',signataires:'[]',observations:'',pv_valide:false};
const opr = {...reception,id:'pv-opr-go',reference_pv:'OPR-RECETTE-01',regime:'public',marche_id:'marche-go',lot_id:'lot-go',
  ccag_version:'2021',date_opr:'2026-12-17',has_reserves:false,reserves_count:0};
const reservesAor = [
  {id:'reserve-aor-1',project_id:id,reception_id:reception.id,number:1,title:'Reprise du seuil de la porte',status:'A faire',
    batiment:'École',local:'Hall',lots:JSON.stringify(['Gros œuvre']),entreprises:JSON.stringify(['Entreprise A']),due_date:'2026-12-24',created_at:'2026-12-17',photos:[]},
  {id:'reserve-aor-2',project_id:id,reception_id:reception.id,number:2,title:'Contrôle de la prise électrique',status:'Levée',
    batiment:'Restaurant',local:'Salle',lots:JSON.stringify(['Électricité']),entreprises:JSON.stringify(['Entreprise B']),due_date:'2027-01-15',created_at:'2026-12-17',photos:[]},
];
// GPA : le point pour mémoire, bien qu'ayant une ancienne date, ne doit pas compter en retard.
const reservesGpa=[
  {...reservesAor[0],id:'gpa-fissure',reception_id:null,number:1,title:'Fissure du seuil après réception',description:'Reprise du joint nécessaire',reponse:'Entreprise avisée.',status:'En cours'},
  {...reservesAor[1],id:'gpa-prise',reception_id:null,number:2,title:'Prise électrique remise en service',status:'Levée'},
  {...reservesAor[0],id:'gpa-memoire',reception_id:null,number:3,title:'Point consigné pour mémoire',status:'Pour mémoire'},
];
const marchesAor=[{id:'marche-go',project_id:id,lot_numero:'01',lot_titre:'Gros œuvre',entreprise_nom:'Entreprise A',type_marche:'forfait',
  objet:'Travaux fictifs',contact_id:null,entreprise_siret:null,date_signature:'2026-08-01',date_notification:'2026-08-03'}];
// RDT : deux marchés indépendants ; une situation payée, une à vérifier, une certifiée.
const marchesRdt=[
  {...marchesAor[0],type_marche:'marche',montant_ht:100000,tva_rate:20,retenue_garantie_pct:5},
  {id:'marche-elec',project_id:id,lot_numero:'02',lot_titre:'Électricité',entreprise_nom:'Entreprise B',type_marche:'marche',
    montant_ht:50000,tva_rate:20,retenue_garantie_pct:5},
];
const situationsRdt=[
  {id:'sit-go-1',project_id:id,marche_id:'marche-go',numero_situation:1,etat:'Payée',mode_saisie:'simple',
    date_situation:'2026-10-31',date_reception_situation:'2026-11-02',date_paiement:'2026-11-20',reference_entreprise:'SIT-GO-01',
    montant_presente_ht:20000,montant_admis_ht:20000},
  {id:'sit-go-2',project_id:id,marche_id:'marche-go',numero_situation:2,etat:'Brouillon',mode_saisie:'simple',
    date_situation:'2026-11-30',date_reception_situation:'2026-12-02',reference_entreprise:'SIT-GO-02',
    montant_presente_ht:50000,montant_admis_ht:45000,notes_moe:'Contrôler les ouvrages admis.'},
  {id:'sit-elec-1',project_id:id,marche_id:'marche-elec',numero_situation:1,etat:'Validée',mode_saisie:'simple',
    date_situation:'2026-11-30',date_reception_situation:'2026-12-02',reference_entreprise:'SIT-ELEC-01',
    montant_presente_ht:10000,montant_admis_ht:10000},
];
const doeRequises=['plans_execution','notices'];
const doeAor={disponible:true,reglages:{deadline_at:'2027-01-15',instructions:null,required_pieces:doeRequises,reminder_enabled:true,reminder_interval_days:7,reminder_max:3},
  requises:doeRequises,synthese:{entreprises:1,aSolliciter:1,enAttente:0,aAnalyser:0,aCorriger:0,visees:0,avancement:0},archive_prete:false,
  entreprises:[{key:'entreprise-a',nom:'Entreprise A',contact_id:null,email:'entreprise-a@example.invalid',lots:[{id:'lot-go',lot_number:'01',lot_title:'Gros œuvre'}],
    request:null,requises:doeRequises,dispenses:[],statut:'a_solliciter',couverture:{requises:doeRequises,manquantes:doeRequises,validees:[],enAttente:[],nonClasses:[],taux:0},
    avis_suggere:'defavorable',prochaine_relance:null,documents:[],visa:null,visas:[]}],
  non_affectes:[],archives:[],recaps_observations:[],moa:{nom:'Commune fictive',email:null}};
const dpgf = {id:'dpgf-fictif',projectId:id,titre:'DPGF fictif',version:'1.0',dateCreation:'2026-08-01',statut:'draft',TVA:20,totalHT:960,totalTTC:1152,
  multiBatiments:false,lots:lots.map(l=>({id:'doc-'+l.id,projectLotId:l.id,numero:l.lot_number,titre:l.lot_title,sousTotal:480,chapitres:[{
    id:'chap-'+l.id,numero:l.lot_number+'.1',titre:'Travaux',lignes:Array.from({length:4},(_,i)=>({id:l.id+'-'+i,numero:l.lot_number+'.1.'+(i+1),designation:'Ouvrage fictif '+(i+1),type:'ouvrage',unite:'m²',quantite:2,prixUnitaire:60,prixTotal:120}))}]}))};
const actRecette = {
  act_phase:'preparation',updated_at:'2026-12-01T10:00:00Z',
  consultation:{
    dce_documents:[
      {id:'piece-rc',nom:'RC fictif',type_doc:'RC',tous_lots:true,lots_ids:[]},
      {id:'piece-cctp',nom:'CCTP fictif lot 01',type_doc:'CCTP',tous_lots:false,lots_ids:['lot-go']},
    ],
    entreprises:[
      {id:'entreprise-audit-a',nom:'Bâtiment fictif A',email:'batiment-a@example.invalid',lots_ids:['lot-go'],envoyer_dce:true,dce_transmis_le:'2026-12-18',visite_creneau_id:'visite-1',visite_presence:'presente',observation:'Accès par la cour'},
      {id:'entreprise-audit-b',nom:'Électricité fictive B',email:'electricite-b@example.invalid',lots_ids:['lot-elec'],envoyer_dce:false,visite_creneau_id:'visite-1',visite_presence:'confirmee',observation:'Prévoir un plan des réseaux'},
    ],
    creneaux_visite:[{id:'visite-1',date_heure:'2026-12-29T09:00'}],
    visite_site:{lieu:'Entrée fictive du groupe scolaire',consignes:'Casque et chaussures de sécurité'},
  },
};
const tvaView = {annee:2026,reglages:{regime:'encaissements',mois_debut:'2026-01',credit_initial:0},alertes:[],zoho:{connecte:false,org_id:null,synced_at:null},
  mois:Array.from({length:12},(_,i)=>{const mois='2026-'+String(i+1).padStart(2,'0'); const selected=i===10;
    return {mois,collectee:selected?[{invoice_id:'facture-fictive',encaissement_id:'enc-fictif',date:'2026-11-18',numero:'FA-2026-001',affaire:name,ttc:32400,tva_saisie:null,tranches:[{taux:20,base:27000,tva:5400}]}]:[],
      achats:[],calcul:{collectee:selected?[{taux:20,base:27000,tva:5400}]:[],brute:selected?5400:0,deductibleImmobilisations:0,deductibleBiens:0,creditAnterieur:0,aPayer:selected?5400:0,credit:0,remboursement:0,creditReporte:0},declaration:null,ecart:false};})};

const known: Record<string, unknown> = {
  '/api/health':{status:'ok'}, '/api/me':{system_role:'admin',role:'Architecte',tenantId:'cabinet-fictif',tenants:[]},
  '/api/billing/status':{plan:'pro',is_expired:false}, '/api/settings':{onboardingCompletedAt:'2026-01-01',agencyName:'Cabinet fictif'},
  '/api/admin/is-admin':{isAdmin:false},'/api/superpdp/status':{connected:false},'/api/chorus-pro/status':{connected:false},
  '/api/notifications/unread-count':{count:0},'/api/messages/unread-count':{count:0},
  '/api/projects':[project], ['/api/projects/'+id]:project,
  ['/api/projects/'+id+'/full']:full, ['/api/projects/'+id+'/lots']:lots,
  ['/api/projects/'+id+'/dpgf']:dpgf,['/api/projects/'+id+'/act']:{act_phase:'preparation',consultation:{},updated_at:'2026-12-01T10:00:00Z'},
  ['/api/projects/'+id+'/reports']:[report,reportOlder],['/api/projects/'+id+'/phase-history']:[{phase:'DET',entered_at:'2026-11-01T08:00:00Z',exited_at:null}],
  '/api/open-items':{[id]:{type:'remarques',count:5}},
  ['/api/projects/'+id+'/time-by-phase']:{by_phase:{PRO:{hours:140,billableHours:128,costCents:840000},ACT:{hours:42,billableHours:36,costCents:252000},DET:{hours:105,billableHours:90,costCents:630000}},unrated_user_ids:[],costs_available:true},
  '/api/team':teams, '/api/contrats_moe':[contract], '/api/invoices':invoices, '/api/milestones':milestones,
  '/api/referentiels':{corpsEtat:[]},'/api/tva':tvaView,
  '/api/accord-cadre-listings':[], '/api/qualifications':[],
  ['/api/projects/'+id+'/depot/eligibility']:{eligible:false,message:'Dépôt désactivé pour la recette'},
  ['/api/projects/'+id+'/depots']:{scelle:false,deadline_at:null,depots:[]},
  ['/api/projects/'+id+'/dpgf/offres']:[],
};
const listPaths = [
  '/api/contacts','/api/project_categories','/api/tenders','/api/notes_honoraires','/api/ordres_de_service','/api/avenants_moe',
  '/api/visas','/api/receptions','/api/reserves','/api/gpa_reserves','/api/permits','/api/rfis','/api/plans','/api/tasks','/api/documents',
  '/api/reunions','/api/meetings','/api/courriers','/api/phone-calls','/api/mail/accounts','/api/mail/links','/api/mail/folder-links',
  '/api/team/join-requests','/api/marches-entreprises/'+id,'/api/reports/cr-fictif/observations','/api/reports/cr-fictif/notes','/api/reports/cr-fictif-ancien/observations','/api/reports/cr-fictif-ancien/notes','/api/croquis',
  ...['members','activity','phase-notes','observations','lot-intervenants','depot/questions','depot/quantites/reponses','dpgf/versions'].map(s=>'/api/projects/'+id+'/'+s),
];
for (const path of listPaths) known[path]=[];

// Régression HONOS : le tableau peut défiler, le document ne le doit jamais.
async function assertLocalTable(region: Locator, label: string) {
  await expect(region).toBeVisible();
  await expect(region.getByRole('table')).toBeVisible();
  const result = await region.evaluate(el => {
    const node = el as HTMLElement;
    const before = node.scrollLeft;
    const range = node.scrollWidth - node.clientWidth;
    node.scrollLeft = range;
    const moved = node.scrollLeft;
    node.scrollLeft = before;
    return { range, moved, right: node.getBoundingClientRect().right, viewport: innerWidth };
  });
  expect.soft(result.right, label + ' : cadre dans la fenêtre').toBeLessThanOrEqual(result.viewport + 1);
  if (result.range > 2) expect.soft(result.moved, label + ' : colonnes accessibles par défilement').toBeGreaterThan(0);
}

async function captureLayoutState(page: Page, info: TestInfo, name: string) {
  const state = await page.evaluate(() => ({
    viewport: innerWidth,
    documentWidth: document.documentElement.scrollWidth,
    overflow: Math.max(0, document.documentElement.scrollWidth - innerWidth),
    // Candidats au débordement : un descendant hors cadre n’est pas à lui seul un bug
    // (tableau défilant), mais son positionnement aide à localiser une fuite.
    outside: Array.from(document.querySelectorAll('main *'))
      .filter(el => el.getBoundingClientRect().right > innerWidth + 1 && el.getBoundingClientRect().width > 0)
      .slice(0, 60).map(el => ({
        tag: el.tagName, className: el.getAttribute('class'), right: Math.round(el.getBoundingClientRect().right),
        position: getComputedStyle(el).position, offsetParent: el instanceof HTMLElement ? el.offsetParent?.tagName : undefined,
      })),
  }));
  await info.attach(name, {body: await page.screenshot({fullPage:true,animations:'disabled'}),contentType:'image/png'});
  await info.attach(name+'-metrics', {body:JSON.stringify(state,null,2),contentType:'application/json'});
  expect.soft(state.overflow, name + ' : aucun débordement de la page').toBe(0);
}

const scenes = [
  ['INFOS',"Synthèse de l'affaire","Données de l'affaire"],
  ['HONOS',"Contrat, honoraires et notes d'honoraires","MOE-2600"],
  ['PRO',"Études de projet : CCTP, DPGF et lots","CCTP"],
  ['ACT',"Assistance pour la passation des contrats de travaux","Lots de travaux"],
  ['DET',"Direction des travaux","Compte-rendu de visite n°"],
  ['AOR','Réception','Reprise du seuil de la porte'],
  ['GPA','Garantie de parfait achèvement','Fissure du seuil après réception'],
  ['RDT','Règlement des travaux','Récapitulatif des situations par lot'],
  ['CORRESPONDANCE',"Correspondance de l'affaire","Courrier postal"],
  ['TVA','TVA à verser','À verser'],
] as const;
for (const [section,panelTitle,marker] of scenes) for (const theme of ['light','dark'] as const) {
  test('phase 2.4 / '+section+' / '+theme, async ({browser,baseURL},info)=>{
    test.skip(info.project.name !== 'desktop-chromium','Matrice de fenêtres exécutée une seule fois');
    test.setTimeout(150000);
    if (!baseURL || !['127.0.0.1','localhost'].includes(new URL(baseURL).hostname)) throw new Error('Recette locale uniquement');
    const origin=new URL(baseURL).origin;
    for (const [size,viewport] of Object.entries({desktop:{width:1440,height:900},tablet:{width:768,height:1024},mobile:{width:360,height:800}})){
      const context=await browser.newContext({viewport,locale:'fr-FR',timezoneId:'Europe/Paris',colorScheme:theme,serviceWorkers:'block',reducedMotion:'reduce'});
      const unknown=new Set<string>(),writes=new Set<string>(),errors:string[]=[],consoleErrors:string[]=[],external=new Set<string>();
      let withNote=false, withActData=false;
      try {
        await context.routeWebSocket('**/*',ws=>ws.close());
        await context.route('**/*',route=>{
          const req=route.request(), url=new URL(req.url());
          if(url.origin!==origin){external.add(url.origin);return route.abort();}
          if(!['GET','HEAD'].includes(req.method())){writes.add(req.method()+' '+url.pathname);return route.fulfill({status:403,json:{error:'Lecture seule - fixture'}});}
          if(url.pathname==='/api/notes_honoraires' && withNote)return route.fulfill({json:[auditNote]});
          if(url.pathname==='/api/projects/'+id+'/act' && withActData)return route.fulfill({json:actRecette});
          if(section==='GPA'&&(url.pathname==='/api/gpa-reserves'||url.pathname==='/api/gpa_reserves'))return route.fulfill({json:reservesGpa});
          if(section==='RDT'){
            if(url.pathname==='/api/marches-entreprises/'+id)return route.fulfill({json:marchesRdt});
            if(url.pathname==='/api/situations/'+id)return route.fulfill({json:situationsRdt});
            if(url.pathname==='/api/projects/'+id+'/sous-traitants')return route.fulfill({json:[{id:'st-go-test',marche_id:'marche-go',nom:'Sous-traitant fictif',objet:'Coffrage'}]});
          }
          if(section==='AOR'){
            if(url.pathname==='/api/projects/'+id+'/full')return route.fulfill({json:{...full,receptions:[reception,opr],reserves:reservesAor,marches_entreprises:marchesAor}});
            if(url.pathname==='/api/receptions')return route.fulfill({json:[reception,opr]});
            if(url.pathname==='/api/reserves')return route.fulfill({json:reservesAor});
            if(url.pathname==='/api/marches-entreprises/'+id)return route.fulfill({json:marchesAor});
            if(url.pathname==='/api/projects/'+id+'/doe')return route.fulfill({json:doeAor});
          }
          if(url.pathname in known)return route.fulfill({json:known[url.pathname]});
          if(url.pathname==='/api/projects/'+id+'/bpu')return route.fulfill({status:404,json:{error:'Document absent'}});
          if(url.pathname.startsWith('/api/')){unknown.add(url.pathname);return route.fulfill({status:501,json:{error:'Route non simulée - fixture'}});}
          return route.continue();
        });
        await context.addInitScript(theme=>{localStorage.setItem('i18nextLng','fr');localStorage.setItem('vite-ui-theme',theme);},theme);
        const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
        page.on('console',m=>{if(m.type()==='error')consoleErrors.push(m.text());});
        await page.clock.setFixedTime(new Date('2026-12-30T12:00:00+01:00'));
        const capture='affaire-'+section.toLowerCase()+'-'+theme+'-'+size;
        let ready=false, failure='';
        try{
          await page.goto(origin+'/e2e/fixtures/project-detail-audit.html?section='+section);
          const panel=section==='TVA'?page.getByRole('main'):page.getByRole('tabpanel',{name:panelTitle,exact:true});
          await expect(panel).toBeVisible({timeout:30000});
          if(section==='TVA') await expect(panel.getByRole('heading',{name:panelTitle})).toBeVisible();
          await expect(panel.getByText(marker,{exact:false}).filter({visible:true}).first()).toBeVisible({timeout:15000});
          if(section!=='TVA'){
            if(size==='mobile')await expect(page.getByRole('navigation',{name:"Fil d'Ariane de l'affaire"})).toBeVisible();
            else await expect(page.getByRole('navigation',{name:'Affaires ouvertes'})).toBeVisible();
          }
          if(section==='HONOS') {
            await expect(panel.getByRole('columnheader',{name:'Honoraires / h'})).toBeAttached();
            await expect(panel.getByRole('button',{name:'Nouvelle note',exact:true})).toBeEnabled();
          }
          await page.evaluate(()=>document.fonts.ready);
          ready=true;
        }catch(e){failure=String(e);}
        const metrics=await page.evaluate(()=>{
          const visible=(e:Element)=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&getComputedStyle(e).visibility!=='hidden';};
          const controls=[...document.querySelectorAll('button,a,input,select,[role="button"],[role="tab"]')].filter(visible);
          const smallControls=controls.filter(e=>{const r=e.getBoundingClientRect();return r.width<24||r.height<24;}).length;
          const clipped=[...document.querySelectorAll('main *')].filter(e=>e instanceof HTMLElement&&visible(e)&&e.clientWidth>0&&e.scrollWidth-e.clientWidth>2&&['auto','scroll','hidden','clip'].includes(getComputedStyle(e).overflowX)).slice(0,40).map(e=>({tag:e.tagName,role:e.getAttribute('role'),overflow:e.scrollWidth-e.clientWidth,mode:getComputedStyle(e).overflowX}));
          const crumb=document.querySelector('nav[aria-label="Fil d\'Ariane de l\'affaire"]')?.getBoundingClientRect(), main=document.querySelector('main')?.getBoundingClientRect();
          return {viewport:innerWidth,documentWidth:document.documentElement.scrollWidth,overflow:Math.max(0,document.documentElement.scrollWidth-innerWidth),dark:document.documentElement.classList.contains('dark'),height:document.documentElement.scrollHeight,smallControls,clipped,crumbBottom:crumb?.bottom,mainTop:main?.top};
        });
        await info.attach(capture,{body:await page.screenshot({fullPage:true,animations:'disabled'}),contentType:'image/png'});
        await info.attach(capture+'-metrics',{body:JSON.stringify({ready,failure,metrics,unknown:[...unknown],writes:[...writes],errors,consoleErrors,blockedOrigins:[...external],url:page.url()},null,2),contentType:'application/json'});
        // Mesures de débordement et d'écritures bloquées : constats à interpréter, pas de modification de données.
        expect.soft(ready,capture+' : écran attendu').toBe(true);
        expect.soft(metrics.dark,capture+' : thème').toBe(theme==='dark');
        expect.soft(errors,capture+' : erreurs JavaScript').toEqual([]);
        if(ready&&section==='PRO'){
          const panel=page.getByRole('tabpanel',{name:panelTitle,exact:true});
          const tree=panel.getByRole('region',{name:'Structure',exact:true});
          const editor=panel.getByRole('region',{name:'Édition',exact:true,includeHidden:true});
          const navigation=panel.getByRole('group',{name:'Espace CCTP',exact:true});
          const first=tree.locator('[data-search-id="lot-go-0"]');
          const second=tree.locator('[data-search-id="lot-go-1"]');
          const compact=size!=='desktop';
          await expect(first).toBeVisible({timeout:30000});
          const width=(await tree.boundingBox())?.width??0;
          expect.soft(width,capture+' : largeur initiale de la structure').toBeGreaterThan(0);
          if(compact){
            await expect(navigation.getByRole('button',{name:'Structure',exact:true})).toHaveAttribute('aria-pressed','true');
            await expect(editor).toBeHidden();
            const panelWidth=(await panel.boundingBox())?.width??0;
            expect.soft(width,capture+' : structure pleine largeur').toBeGreaterThanOrEqual(panelWidth*0.9);
          }else{
            await expect(navigation).toHaveCount(0);
            await expect(editor).toBeVisible();
          }
          await captureLayoutState(page,info,capture+'-structure');
          await first.getByText('Ouvrage fictif 1',{exact:true}).click();
          await expect(editor).toBeVisible();
          const title=editor.locator('input[placeholder="Titre…"]');
          await expect(title).toHaveValue('Ouvrage fictif 1');
          const editorWidth=(await editor.boundingBox())?.width??0;
          if(compact){
            await expect(tree).toBeHidden();
            const edition=navigation.getByRole('button',{name:'Édition',exact:true});
            await expect(edition).toHaveAttribute('aria-pressed','true');
            await expect(edition).toBeFocused();
            expect.soft(editorWidth,capture+' : largeur conservée au passage en édition').toBeGreaterThanOrEqual(width-1);
          }else{
            await expect(tree).toBeVisible();
            expect.soft(editorWidth,capture+' : édition à côté de la structure').toBeGreaterThan(width);
          }
          await captureLayoutState(page,info,capture+'-edition');
          if(compact){
            const structure=navigation.getByRole('button',{name:'Structure',exact:true});
            const edition=navigation.getByRole('button',{name:'Édition',exact:true});
            await structure.click();
            await expect(first).toBeVisible();
            await expect(first.getByRole('checkbox')).toBeChecked();
            await second.getByRole('checkbox').check();
            await expect(first.getByRole('checkbox')).toBeChecked();
            await expect(second.getByRole('checkbox')).toBeChecked();
            await expect(editor).toBeHidden();
            await edition.click();
            await expect(editor).toBeVisible();
            await expect(editor.getByRole('heading',{name:/2 éléments sélectionnés/i})).toBeVisible();
            await captureLayoutState(page,info,capture+'-multiselection');
            await structure.click();
            await second.getByText('Ouvrage fictif 2',{exact:true}).click();
            await expect(title).toHaveValue('Ouvrage fictif 2');
            await expect(tree).toBeHidden();
          }
          expect.soft(writes.size,capture+' : aucune écriture').toBe(0);
          expect.soft(errors,capture+' : erreurs après navigation CCTP').toEqual([]);
          await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBe(0);
        }
        if(ready&&section==='ACT'){
          const panel=page.getByRole('tabpanel',{name:panelTitle,exact:true});
          const compact=size!=='desktop';
          const selector=panel.getByRole('combobox',{name:'Étape de consultation'});
          const navigation=panel.getByRole('navigation',{name:'Étapes ACT'});
          if(compact){
            await expect(selector).toBeVisible();
            await expect(selector).toHaveValue('preparation');
            await expect(selector.locator('option')).toHaveCount(7);
            await expect(selector.locator('option').last()).toHaveText('7/7 — Marchés de travaux');
            await expect(navigation).toBeHidden();
            expect.soft((await selector.boundingBox())?.height??0,capture+' : choix de phase tactile').toBeGreaterThanOrEqual(44);
          }else{
            await expect(navigation).toBeVisible();
            await expect(navigation.getByRole('button')).toHaveCount(7);
            await expect(navigation.getByRole('button',{name:'Préparation',exact:true})).toHaveAttribute('aria-current','step');
          }
          const save=panel.getByRole('button',{name:'Sauvegarder',exact:true});
          await expect(save).toBeVisible();
          const companies=panel.getByRole('region',{name:'Suivi des entreprises consultées'});
          const actions=companies.getByRole('group',{name:'Commandes des entreprises consultées'});
          for(const label of ['Excel','PDF','Rechercher','Ajouter']){
            const action=actions.getByRole('button',{name:label,exact:true});
            await expect(action).toBeVisible();
            const bounds=await action.boundingBox();
            const group=await actions.boundingBox();
            expect.soft((bounds?.x??0)+(bounds?.width??0),capture+' : '+label+' dans le cadre').toBeLessThanOrEqual((group?.x??0)+(group?.width??0)+1);
            if(compact) expect.soft(bounds?.height??0,capture+' : cible tactile '+label).toBeGreaterThanOrEqual(44);
          }
          await assertLocalTable(panel.getByRole('region',{name:'Tableau des lots de travaux'}),capture+' / lots');
          await expect(companies.getByText('Aucune entreprise consultée.',{exact:true})).toBeVisible();
          const add=actions.getByRole('button',{name:'Ajouter',exact:true});
          await add.click();
          const form=companies.getByRole('form',{name:'Ajouter une entreprise à la consultation'});
          await expect(form).toBeVisible();
          await captureLayoutState(page,info,capture+'-ajout-entreprise');
          await form.getByRole('button',{name:'Annuler',exact:true}).click();
          await expect(form).toBeHidden();

          // Consultation remplie uniquement dans le navigateur de recette. Aucun
          // formulaire métier ni changement d'étape (qui enregistre) soumis.
          withActData=true;
          await page.goto(origin+'/e2e/fixtures/project-detail-audit.html?section=ACT');
          await expect(companies.locator('[data-entreprise-id="entreprise-audit-a"]')).toBeVisible({timeout:30000});
          const matrix=panel.getByRole('region',{name:'Matrice des pièces du DCE'});
          await assertLocalTable(matrix,capture+' / matrice DCE');
          await expect(matrix.getByRole('checkbox',{name:'RC fictif, lot 01'})).toHaveAttribute('aria-checked','true');
          if(compact){
            await expect(companies.getByRole('region',{name:'Fiches des entreprises consultées'})).toBeVisible();
            await expect(companies.getByRole('region',{name:'Tableau des entreprises consultées'})).toHaveCount(0);
          }else{
            await assertLocalTable(companies.getByRole('region',{name:'Tableau des entreprises consultées'}),capture+' / entreprises');
          }
          const row=companies.locator('[data-entreprise-id="entreprise-audit-a"]');
          await expect(row.getByRole('textbox',{name:'Observation pour Bâtiment fictif A'})).toHaveValue('Accès par la cour');
          await expect(companies.getByRole('region',{name:'Créneaux de visites'}).getByText('2 entreprises inscrites · 1 présente',{exact:true})).toBeVisible();
          await captureLayoutState(page,info,capture+'-consultation-remplie');
          const visit=row.getByRole('button',{name:/Gérer la visite de Bâtiment fictif A/});
          await visit.click();
          const dialog=page.getByRole('dialog',{name:'Rendez-vous de visite — Bâtiment fictif A'});
          await expect(dialog).toBeVisible();
          await expect(dialog.getByRole('combobox',{name:'Présence à la visite de Bâtiment fictif A'})).toHaveValue('presente');
          await captureLayoutState(page,info,capture+'-visite');
          await page.keyboard.press('Escape');
          await expect(dialog).toBeHidden();
          await expect(visit).toBeFocused();
          expect.soft(writes.size,capture+' : aucune écriture').toBe(0);
          expect.soft(errors,capture+' : erreurs après navigation ACT').toEqual([]);
          await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBe(0);
        }
        if(ready&&section==='DET'){
          const panel=page.getByRole('tabpanel',{name:panelTitle,exact:true});
          const number=panel.getByRole('spinbutton',{name:'Numéro du compte-rendu'});
          const newer=panel.getByRole('button',{name:'Compte-rendu plus récent'});
          const older=panel.getByRole('button',{name:'Compte-rendu plus ancien'});
          await expect(number).toHaveValue('8');
          await expect(newer).toBeDisabled();
          if(size!=='desktop'){
            const tabs=panel.getByRole('tablist',{name:'Sections du chantier'});
            const more=tabs.getByRole('tab',{name:'Plus',exact:true});
            const b=await more.boundingBox(), t=await tabs.boundingBox();
            expect(b&&t&&b.x+b.width<=t.x+t.width+1).toBeTruthy();
            expect(b?.height).toBeGreaterThanOrEqual(44);
            await more.click();
            const sheet=page.getByRole('dialog',{name:'Autres sections du chantier'});
            await expect(sheet).toBeVisible();
            await page.keyboard.press('Escape');
            await expect(sheet).not.toBeVisible();
            await expect(more).toBeFocused();
            await panel.getByRole('button',{name:/Tous les comptes-rendus/}).click();
            const history=page.getByRole('dialog',{name:'Comptes-rendus du chantier'});
            await expect(history.getByRole('button',{name:/CR 8/})).toHaveAttribute('aria-current','true');
            await captureLayoutState(page,info,capture+'-historique');
            await history.getByRole('button',{name:/CR 7/}).click();
            await expect(history).not.toBeVisible();
          }else{
            await panel.getByRole('region',{name:'Historique des comptes-rendus'}).getByRole('button',{name:/CR 7/}).click();
          }
          await expect(number).toHaveValue('7');
          await expect(older).toBeDisabled();
          await newer.click();
          await expect(number).toHaveValue('8');
          const actions=panel.getByRole('group',{name:'Actions du compte-rendu'});
          for(const label of ['PDF','Dupliquer','Diffuser']){
            const action=actions.getByRole('button',{name:label,exact:true});
            await expect(action).toBeVisible();
            const b=await action.boundingBox();
            expect(b&&b.x>=0&&b.x+b.width<=viewport.width+1).toBeTruthy();
            if(size!=='desktop')expect(b?.height).toBeGreaterThanOrEqual(44);
          }
          const follow=panel.getByRole('region',{name:'Présence & suivi des lots'});
          await follow.scrollIntoViewIfNeeded();
          await expect(follow.getByRole('combobox',{name:'Statut de présence, Gros œuvre'})).toHaveValue('P');
          await expect(follow.getByRole('combobox',{name:'Statut de présence, Électricité'})).toHaveValue('AE');
          let go: Locator=follow;
          if(size==='desktop'){
            await assertLocalTable(follow.getByRole('region',{name:'Tableau du suivi des lots'}),capture+' / suivi des lots');
          }else{
            const cards=follow.getByRole('list',{name:'Fiches du suivi des lots'});
            await expect(cards.getByRole('listitem')).toHaveCount(2);
            go=cards.locator('[data-lot-id="lot-go"]');
            const expand=go.getByRole('button',{name:/Déplier le suivi du lot/});
            await expand.click();
            await expect(go.locator('button[aria-expanded]')).toHaveAttribute('aria-expanded','true');
          }
          await expect(go.getByRole('spinbutton',{name:'Effectif, Gros œuvre'})).toHaveValue('6');
          await expect(go.getByRole('spinbutton',{name:'Retard de la semaine en jours, Gros œuvre'})).toHaveValue('3');
          await expect(go.locator('output[aria-label="Retard cumulé en jours, Gros œuvre, calculé"]')).toHaveText('5');
          await expect(go.getByRole('checkbox',{name:size==='desktop'?'Convoqué à la prochaine réunion, Gros œuvre':'Convoqué à la prochaine réunion',exact:true})).toBeChecked();
          const place=go.getByRole('textbox',{name:'Lieu de la réunion, Gros œuvre'});
          const time=go.locator('input[type="time"][aria-label="Heure de convocation, Gros œuvre"]');
          if(size==='mobile'){
            await expect(place).toHaveCount(0);
            await expect(time).toHaveCount(0);
          }else{
            await expect(place).toHaveValue('Salle de réunion');
            await expect(time).toHaveValue('09:30');
          }
          await captureLayoutState(page,info,capture+'-suivi-lots');
          const penalty=go.getByRole('button',{name:'Ajouter une pénalité, Gros œuvre'});
          await penalty.click();
          const dialog=page.getByRole('dialog',{name:'Pénalités',exact:true});
          await expect(dialog.getByText('Total',{exact:true})).toBeVisible();
          await captureLayoutState(page,info,capture+'-penalite');
          await page.keyboard.press('Escape');
          await expect(dialog).not.toBeVisible();
          await expect(penalty).toBeFocused();
          expect.soft([...writes],capture+' : aucune écriture').toEqual([]);
          expect.soft(errors,capture+' : erreurs JavaScript').toEqual([]);
        }
        if(ready&&section==='AOR'){
          const panel=page.getByRole('tabpanel',{name:panelTitle,exact:true});
          const nav=panel.getByRole('navigation',{name:'Sections de la réception'});
          const buttons=nav.getByRole('button');
          await expect(buttons).toHaveCount(4);
          if(size!=='desktop'){
            const frame=await nav.boundingBox();
            for(const button of await buttons.all()){
              const b=await button.boundingBox();
              expect(frame&&b&&b.x>=frame.x&&b.x+b.width<=frame.x+frame.width+1).toBeTruthy();
              expect(b?.height).toBeGreaterThanOrEqual(44);
            }
          }
          const reserves=panel.getByRole('region',{name:'Réserves',exact:true});
          const filters=reserves.getByRole('group',{name:'Filtrer les réserves'});
          await filters.getByRole('button',{name:'Toutes',exact:true}).click();
          const search=reserves.getByRole('searchbox',{name:'Rechercher une réserve'});
          await expect(reserves.getByText('Reprise du seuil de la porte',{exact:true})).toBeVisible();
          await expect(reserves.getByText('Contrôle de la prise électrique',{exact:true})).toBeVisible();
          await search.fill('seuil');
          await expect(reserves.getByText('Contrôle de la prise électrique',{exact:true})).toHaveCount(0);
          await search.fill('');
          await filters.getByRole('button',{name:'Levées',exact:true}).click();
          await expect(reserves.getByText('Contrôle de la prise électrique',{exact:true})).toBeVisible();
          await expect(reserves.getByText('Reprise du seuil de la porte',{exact:true})).toHaveCount(0);
          await filters.getByRole('button',{name:'Toutes',exact:true}).click();
          if(size!=='mobile')await assertLocalTable(reserves.getByRole('region',{name:'Tableau : Réserves'}),capture+' / réserves');
          await captureLayoutState(page,info,capture+'-reserves');
          const doeButton=nav.getByRole('button',{name:/DOE/});
          await doeButton.click();
          const doe=panel.getByRole('region',{name:'DOE',exact:true});
          await expect(doe.getByRole('button',{name:'Ouvrir le dossier de Entreprise A'})).toBeVisible();
          await expect(doe.getByRole('progressbar',{name:'Avancement des visas'})).toHaveAttribute('aria-valuenow','0');
          if(size!=='desktop')await expect(reserves).not.toBeVisible();
          await captureLayoutState(page,info,capture+'-doe');
          await nav.getByRole('button',{name:/Réception/}).click();
          const pv=panel.getByRole('region',{name:'Réception',exact:true});
          await expect(pv.getByText('OPR-RECETTE-01',{exact:false}).filter({visible:true}).first()).toBeVisible();
          if(size==='desktop')await assertLocalTable(pv.getByRole('region',{name:"PV d'OPR par lot",exact:true}),capture+' / OPR');
          else await expect(pv.getByRole('list',{name:"PV d'OPR par lot",exact:true})).toBeVisible();
          await expect(pv.getByText('PV-RECETTE-01',{exact:true}).filter({visible:true})).toBeVisible();
          if(size!=='mobile'){
            const table=pv.getByRole('region',{name:'Procès-verbaux de réception',exact:true});
            await assertLocalTable(table,capture+' / PV général');
            const contained=await table.evaluate(el=>el.querySelector<HTMLElement>('th .sr-only')?.offsetParent===el);
            expect(contained,capture+' : libellé de colonne ancré dans son tableau').toBe(true);
          }
          await captureLayoutState(page,info,capture+'-reception');
          await pv.getByRole('button',{name:'Nouveau procès-verbal',exact:true}).click();
          const reference=pv.getByRole('textbox',{name:'Référence du PV'});
          await reference.fill('PV-BROUILLON-TEST');
          await pv.getByRole('button',{name:'Ajouter une réserve',exact:true}).click();
          await pv.getByRole('textbox',{name:'Intitulé de la réserve 1'}).fill('Vérifier la finition');
          await pv.getByRole('button',{name:'Ajouter un signataire',exact:true}).click();
          await pv.getByRole('textbox',{name:'Nom du signataire'}).fill('Signataire fictif');
          await pv.getByRole('textbox',{name:'Qualité du signataire'}).fill('Maître d’ouvrage');
          await expect(reference).toHaveValue('PV-BROUILLON-TEST');
          await captureLayoutState(page,info,capture+'-formulaire-pv');
          await pv.getByRole('button',{name:'Annuler',exact:true}).click();
          await expect(reference).toHaveCount(0);
          await nav.getByRole('button',{name:/Plans/}).click();
          const plans=panel.getByRole('region',{name:'Plans',exact:true});
          await expect(plans.getByText('Aucun plan déposé pour cette opération.').filter({visible:true}).first()).toBeVisible();
          await captureLayoutState(page,info,capture+'-plans');
          expect.soft([...writes],capture+' : aucune écriture').toEqual([]);
          expect.soft(errors,capture+' : erreurs JavaScript').toEqual([]);
        }
        if(ready&&section==='GPA'){
          const panel=page.getByRole('tabpanel',{name:panelTitle,exact:true});
          const filters=panel.getByRole('group',{name:'Filtrer les réserves'});
          const search=panel.getByRole('searchbox',{name:'Rechercher une réserve'});
          const fissure=panel.getByRole('button',{name:/Ouvrir la réserve n° 1 : Fissure/});
          const prise=panel.getByRole('button',{name:/Ouvrir la réserve n° 2 : Prise/});
          const memoire=panel.getByRole('button',{name:/Ouvrir la réserve n° 3 : Point/});
          await filters.getByRole('button',{name:'Toutes',exact:true}).click();
          await expect(fissure).toBeVisible();
          await expect(prise).toBeVisible();
          await expect(memoire).toBeVisible();
          await expect(panel.getByRole('combobox',{name:'Statut de la réserve n° 1'})).toHaveValue('En cours');
          await filters.getByRole('button',{name:'En retard',exact:true}).click();
          await expect(fissure).toBeVisible();
          await expect(prise).toHaveCount(0);
          await expect(memoire).toHaveCount(0);
          await captureLayoutState(page,info,capture+'-retards');
          await filters.getByRole('button',{name:'Levées',exact:true}).click();
          await expect(prise).toBeVisible();
          await expect(fissure).toHaveCount(0);
          await filters.getByRole('button',{name:'Toutes',exact:true}).click();
          await search.fill('fissure');
          await expect(fissure).toBeVisible();
          await expect(prise).toHaveCount(0);
          await search.fill('');
          if(size!=='mobile')await assertLocalTable(panel.getByRole('region',{name:'Tableau : Réserves de parfait achèvement (GPA)'}),capture+' / réserves GPA');
          await captureLayoutState(page,info,capture+'-liste');
          // Ouvrir une vraie fiche par son bouton, puis naviguer sans modifier ni enregistrer.
          await fissure.focus();
          await fissure.press('Enter');
          const detail=page.getByRole('dialog',{name:'Réserve N° 1',exact:true});
          await expect(detail.getByRole('textbox',{name:'Intitulé'})).toHaveValue('Fissure du seuil après réception');
          await expect(detail.getByRole('textbox',{name:'Suivi / réponse'})).toHaveValue('Entreprise avisée.');
          await expect(detail.getByRole('combobox',{name:'Statut rapide'})).toHaveValue('En cours');
          await captureLayoutState(page,info,capture+'-fiche');
          const nav=detail.getByRole('group',{name:'Naviguer entre les réserves'});
          const next=nav.getByRole('button',{name:'Réserve suivante'});
          if(await next.isEnabled())await next.click();else await nav.getByRole('button',{name:'Réserve précédente'}).click();
          const other=page.getByRole('dialog',{name:/Réserve N° [23]/});
          await expect(other).toBeVisible();
          await expect(other.getByRole('textbox',{name:'Intitulé'})).not.toHaveValue('Fissure du seuil après réception');
          await other.getByRole('button',{name:'Fermer',exact:true}).click();
          await expect(other).not.toBeVisible();
          // Annuler un brouillon local : aucun POST/PUT ne doit être effectué.
          await panel.getByRole('button',{name:'Créer une réserve',exact:true}).click();
          const draft=page.getByRole('dialog',{name:'Nouvelle réserve',exact:true});
          await draft.getByRole('textbox',{name:'Intitulé'}).fill('Réserve fictive non enregistrée');
          await draft.getByRole('textbox',{name:'Bâtiment'}).fill('École');
          await draft.getByRole('textbox',{name:'Local'}).fill('Hall');
          await draft.getByRole('textbox',{name:'Commentaire'}).fill('Brouillon de recette');
          await expect(draft.getByRole('button',{name:'Créer la réserve',exact:true})).toBeEnabled();
          await captureLayoutState(page,info,capture+'-creation');
          await draft.getByRole('button',{name:'Annuler',exact:true}).click();
          await expect(draft).not.toBeVisible();
          await expect(panel.getByText('Réserve fictive non enregistrée',{exact:true})).toHaveCount(0);
          expect.soft([...writes],capture+' : aucune écriture').toEqual([]);
          expect.soft(errors,capture+' : erreurs JavaScript').toEqual([]);
        }
        if(ready&&section==='RDT'){
          const panel=page.getByRole('tabpanel',{name:panelTitle,exact:true});
          const go=panel.getByRole('region',{name:'Lot 01 · Gros œuvre',exact:true});
          const elec=panel.getByRole('region',{name:'Lot 02 · Électricité',exact:true});
          const recapGo=panel.getByRole('region',{name:'Récapitulatif : 01 Gros œuvre',exact:true});
          const recapElec=panel.getByRole('region',{name:'Récapitulatif : 02 Électricité',exact:true});
          await assertLocalTable(recapGo,capture+' / récapitulatif GO');
          await assertLocalTable(recapElec,capture+' / récapitulatif électricité');
          await expect(recapGo).toHaveAttribute('tabindex','0');
          // Cumul indépendant par marché ; retenue de garantie de 5 % sur le TTC.
          const euro=(n:number)=>n.toLocaleString('fr-FR',{style:'currency',currency:'EUR'});
          const row2=recapGo.getByRole('row').nth(2);
          await expect(row2.getByRole('cell').nth(2)).toHaveText(euro(45000));
          await expect(row2.getByRole('cell').nth(3)).toHaveText(euro(25000));
          await expect(row2.getByRole('cell').nth(4)).toHaveText(euro(28500));
          await expect(row2.getByRole('cell').nth(8)).toHaveText(euro(1500));
          await expect(recapGo.getByRole('row').nth(1).getByRole('cell').nth(7)).toHaveText(euro(0));
          await expect(recapElec.getByRole('row').nth(1).getByRole('cell').nth(4)).toHaveText(euro(11400));
          await expect(go.getByRole('progressbar')).toHaveAttribute('aria-valuenow','45');
          await expect(elec.getByRole('progressbar')).toHaveAttribute('aria-valuenow','20');
          if(size!=='mobile')await assertLocalTable(go.getByRole('region',{name:'Situations de travaux et certificats de paiement : Lot 01 · Gros œuvre'}),capture+' / liste GO');
          await captureLayoutState(page,info,capture+'-recapitulatifs');
          const add=panel.getByRole('button',{name:'Ajouter un marché',exact:true});
          await add.click();
          const market=page.getByRole('dialog',{name:'Nouveau marché de travaux'});
          await expect(market).toBeFocused();
          const close=market.getByRole('button',{name:'Fermer',exact:true});
          await page.keyboard.press('Tab');
          await expect(close).toBeFocused();
          await page.keyboard.press('Shift+Tab');
          await expect(market.getByRole('button',{name:'Enregistrer',exact:true})).toBeFocused();
          await market.getByRole('textbox',{name:'Entreprise',exact:true}).fill('Entreprise fictive non enregistrée');
          await captureLayoutState(page,info,capture+'-marche');
          await market.getByRole('button',{name:'Annuler',exact:true}).click();
          await expect(market).not.toBeVisible();
          await expect(add).toBeFocused();
          const open=go.getByRole('button',{name:'Ouvrir la situation n° 2 de Entreprise A',exact:true});
          await open.focus();
          await open.press('Enter');
          const situation=page.getByRole('dialog',{name:'Situation de travaux n° 2'});
          const admitted=situation.getByRole('spinbutton',{name:'Cumul HT admis',exact:true});
          await expect(admitted).toHaveValue('45000');
          const preview=situation.getByRole('complementary',{name:'Certificat de paiement',exact:true});
          await expect(preview.getByText(euro(28500),{exact:true})).toBeVisible();
          await admitted.fill('40000');
          await expect(preview.getByText(euro(22800),{exact:true})).toBeVisible();
          await captureLayoutState(page,info,capture+'-situation');
          // Le mode détaillé réutilise le DPGF local ; le tableau reste dans la fenêtre.
          await situation.getByRole('radio',{name:'Avancement par ligne du DPGF',exact:true}).click();
          const lines=situation.getByRole('region',{name:'Avancement par ligne du DPGF',exact:true});
          await assertLocalTable(lines,capture+' / avancement détaillé');
          const lineFilter=situation.getByRole('searchbox',{name:'Filtrer les lignes'});
          await lineFilter.fill('Ouvrage fictif 1');
          await expect(lines.getByText('Ouvrage fictif 1',{exact:false})).toBeVisible();
          await expect(lines.getByText('Ouvrage fictif 2',{exact:false})).toHaveCount(0);
          await lineFilter.fill('');
          await captureLayoutState(page,info,capture+'-avancement-detaille');
          await situation.getByRole('radio',{name:'Montant global',exact:true}).click();
          // Échap ne ferme pas la situation tant que la confirmation est active.
          await page.keyboard.press('Escape');
          const confirmation=page.getByRole('alertdialog',{name:'Fermer sans enregistrer ?'});
          await expect(confirmation).toBeVisible();
          await confirmation.getByRole('button',{name:'Continuer la saisie',exact:true}).click();
          await expect(situation).toBeVisible();
          await expect(admitted).toHaveValue('40000');
          await page.keyboard.press('Escape');
          await confirmation.getByRole('button',{name:'Fermer sans enregistrer',exact:true}).click();
          await expect(situation).not.toBeVisible();
          await expect(open).toBeFocused();
          await expect(row2.getByRole('cell').nth(2)).toHaveText(euro(45000));
          const paid=go.getByRole('button',{name:'Ouvrir la situation n° 1 de Entreprise A',exact:true});
          await paid.click();
          const locked=page.getByRole('dialog',{name:'Situation de travaux n° 1'});
          await expect(locked.getByRole('spinbutton',{name:'Cumul HT admis',exact:true})).toBeDisabled();
          await captureLayoutState(page,info,capture+'-situation-payee');
          await page.keyboard.press('Escape');
          await expect(locked).not.toBeVisible();
          await expect(paid).toBeFocused();
          expect.soft([...writes],capture+' : aucune écriture').toEqual([]);
          expect.soft(errors,capture+' : erreurs JavaScript').toEqual([]);
        }
        if(ready&&section==='HONOS'){
          const panel=page.getByRole('tabpanel',{name:panelTitle,exact:true});
          expect.soft(metrics.overflow,capture+' : aucun débordement de la page').toBe(0);
          await assertLocalTable(panel.getByRole('region',{name:'Rentabilité par phase'}), capture+' / rentabilité');
          await assertLocalTable(panel.getByRole('region',{name:"Avenants au contrat de maîtrise d'œuvre"}), capture+' / avenants');
          await panel.getByRole('button',{name:'Nouvelle note',exact:true}).click();
          await expect(panel.locator('#note-numero')).toBeVisible();
          await expect(panel.getByRole('button',{name:'Créer la note',exact:true})).toBeVisible();
          await assertLocalTable(panel.getByRole('region',{name:'Ventilation par mission'}),capture+' / ventilation');
          await captureLayoutState(page,info,capture+'-nouvelle-note');
          await panel.getByRole('button',{name:'Annuler',exact:true}).click();
          await expect(panel.locator('#note-numero')).not.toBeVisible();
          await panel.getByRole('button',{name:'Nouvel avenant',exact:true}).click();
          await expect(panel.locator('#avenant-numero')).toBeVisible();
          await captureLayoutState(page,info,capture+'-nouvel-avenant');
          await panel.getByRole('button',{name:'Annuler',exact:true}).click();
          await expect(panel.locator('#avenant-numero')).not.toBeVisible();
          // Même affaire, cette fois avec une note existante : montants et actions
          // doivent rester lisibles sans créer, modifier ou supprimer de document.
          withNote=true;
          await page.goto(origin+'/e2e/fixtures/project-detail-audit.html?section=HONOS');
          await expect(panel.getByText('NH-FA-TEST',{exact:true})).toBeVisible({timeout:30000});
          for(const label of ['Télécharger la note en PDF','Modifier la note','Supprimer la note']){
            const action=panel.getByRole('button',{name:label,exact:true});
            await expect(action).toBeVisible();
            if(size==='mobile'){
              const bounds=await action.boundingBox();
              expect.soft(bounds?.width??0,label+' : largeur tactile').toBeGreaterThanOrEqual(44);
              expect.soft(bounds?.height??0,label+' : hauteur tactile').toBeGreaterThanOrEqual(44);
            }
          }
          await captureLayoutState(page,info,capture+'-note-existante');
          expect.soft(writes.size,capture+' : aucune écriture').toBe(0);
          expect.soft(errors,capture+' : erreurs après ouverture des formulaires').toEqual([]);
          await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBe(0);
        }
        if(ready&&section==='INFOS'&&size==='mobile'){
          const picker=page.getByRole('button',{name:/Changer de section/});
          await picker.click();
          const sheet=page.getByRole('dialog',{name:'Aller à la section'});
          await expect(sheet).toBeVisible();
          await info.attach(capture+'-sections',{body:await page.screenshot({animations:'disabled'}),contentType:'image/png'});
          await page.keyboard.press('Escape');
          await expect(sheet).not.toBeVisible();
          await expect(picker).toBeFocused();
        }
      }finally{await context.close();}
    }
  });
}
