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
const projectTabs = [
  ['TACHES','Tâches de l\'affaire'], ['HONOS','Contrat, honoraires et notes d\'honoraires'],
  ['INSPIRATION','Inspirations et planches d’ambiance'], ['DIAG','Diagnostics : rapports de diagnostic et étude de sol'],
  ['CT','Contrôle technique : consultation du bureau de contrôle'], ['CSPS','CSPS : consultation du coordinateur sécurité et protection de la santé'],
  ['PRO','Études de projet : CCTP, DPGF et lots'], ['NOTICES','Notices de l’opération'],
  ['ACT','Assistance pour la passation des contrats de travaux'], ['VISA','Visas'], ['DET','Direction des travaux'],
  ['RDT','Règlement des travaux'], ['AOR','Réception'], ['GPA','Garantie de parfait achèvement'],
  ['DOCS','Documents de l\'affaire'], ['CORRESPONDANCE','Correspondance de l\'affaire'],
] as const;
type Action = {kind:'pro'|'det'|'aor'|'modal'|'settings'|'tender';label:string;section?:string;title?:string;content?:string};
type PageScenario = {id:string;path:string;endpoint:string;marker:string|RegExp;kind:string;tab?:string;action?:Action};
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
  ['competition','Veille concurrentielle',"Avis de résultats et d'attribution"],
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
  {id:'contacts',path:'/contacts',endpoint:'/api/contacts',marker:/Entreprise fictive|Camille Recette/,kind:'text'},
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
    try{
      await context.routeWebSocket('**/*',ws=>ws.close());
      await context.route('**/*',async route=>{
        const req=route.request(),u=new URL(req.url());
        if(u.origin===authOrigin&&u.pathname==='/auth/v1/user'&&req.method()==='GET')return route.fulfill({json:user,headers:{'access-control-allow-origin':base.origin}});
        if(u.origin===authOrigin&&u.pathname==='/auth/v1/user'&&req.method()==='OPTIONS')return route.fulfill({status:204,headers:{'access-control-allow-origin':base.origin,'access-control-allow-methods':'GET, OPTIONS','access-control-allow-headers':'*'}});
        if(u.origin!==base.origin){blocked.add(u.origin);return route.abort();}
        if(!['GET','HEAD'].includes(req.method())){blocked.add(req.method()+' '+u.pathname);return route.fulfill({status:403,json:{error:'Écriture interdite dans la recette'}});}
        if(u.pathname.startsWith('/api/')){
          if(u.pathname==='/api/tender-rss-matches'&&u.searchParams.has('page'))return route.fulfill({json:{items:[],total:0}});
          if(Object.hasOwn(data,u.pathname))return route.fulfill({json:data[u.pathname]});
          // No invented data shape for unverified API contracts: record missing.
          if(u.pathname==='/api/projects/'+projectId+'/dpgf'||u.pathname==='/api/projects/'+projectId+'/bpu')return route.fulfill({status:404,json:{error:'Document non créé dans le cabinet fictif'}});
          missing.add(u.pathname);
          return route.fulfill({status:501,json:{error:'API sans fixture : '+u.pathname}});
        }
        return route.continue();
      });
      await context.addInitScript(({origin,session,theme})=>{
        if(location.origin!==origin)return;
        localStorage.setItem('sb-placeholder-auth-token',JSON.stringify(session));
        localStorage.setItem('vite-ui-theme',theme);
        localStorage.setItem('i18nextLng','fr');
      },{origin:base.origin,session,theme});
      const page=await context.newPage();
      page.on('pageerror',err=>errors.push(err.message));
      let ready=false;
      try{
        const response=page.waitForResponse(r=>new URL(r.url()).pathname===scenario.endpoint&&r.request().method()==='GET'&&r.ok(),{timeout:30000});
        await Promise.all([response,page.goto(scenario.path,{waitUntil:'domcontentloaded'})]);
        await expect.poll(()=>new URL(page.url()).pathname).toBe(new URL(scenario.path,base.origin).pathname);
        if(scenario.tab) await expect.poll(()=>new URL(page.url()).searchParams.get('tab')).toBe(scenario.tab);
        if(scenario.id.startsWith('equipe-'))await expect.poll(()=>new URL(page.url()).searchParams.get('tab')).toBe(new URL(scenario.path,base.origin).searchParams.get('tab'));
        // Select the application shell, not a nested workspace landmark (Notices).
        const main=page.locator('main:not(main main)');
        await expect(main).toBeVisible({timeout:30000});
        if(scenario.id==='factures'){
          const row=main.getByText('AUDIT-F001',{exact:true}).filter({visible:true});
          if(!await row.count()) {
            await main.getByRole('row').filter({hasText:project.name}).filter({visible:true}).first().click();
          }
          await expect(row.first()).toBeVisible({timeout:15000});
        }else if(scenario.id==='dashboard'&&size.id==='mobile'){
          await expect(main.getByText(/Bonjour Architecte/i).filter({visible:true}).first()).toBeVisible({timeout:15000});
        }else if(scenario.id==='fiche-affaire'){
          await expect(main.getByRole('tabpanel').getByText(project.name,{exact:true}).filter({visible:true}).first()).toBeVisible({timeout:15000});
        }else if(scenario.kind==='tabpanel'){
          const panel=main.getByRole('tabpanel',{name:scenario.marker,exact:true});
          await expect(panel).toBeVisible({timeout:15000});
          await expect(panel).not.toBeEmpty();
        }else if(scenario.kind==='value'){
          await expect(main.locator('input[value="Cabinet de recette fictif"]').filter({visible:true}).first()).toBeVisible({timeout:15000});
        }else{
          const marker=scenario.kind==='heading'?main.getByRole('heading',{name:scenario.marker}):main.getByText(scenario.marker,{exact:false});
          await expect(marker.filter({visible:true}).first()).toBeVisible({timeout:15000});
        }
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
          const control=main.getByRole('button',{name:new RegExp('^'+action.label+'(?:\\s+\\d+)?$','i')}).filter({visible:true}).first();
          await control.click();
          await expect.poll(()=>control.evaluate(el=>(el as HTMLElement).style.borderColor)).toBe('var(--tblr-primary)');
          if(action.content)await expect(main.getByText(action.content,{exact:false}).filter({visible:true}).first()).toBeVisible({timeout:15000});
        }
        if(action?.kind==='modal'){
          await main.getByRole('button',{name:action.label,exact:true}).filter({visible:true}).first().click();
          await expect(page.getByRole('heading',{name:action.title,exact:true}).filter({visible:true}).first()).toBeVisible();
        }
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
          const afterEscape=await page.getByRole('heading',{name:scenario.action.title,exact:true}).filter({visible:true}).count();
          await info.attach('modal-focus-diagnostic',{body:JSON.stringify({initial:focus,tabSequence,headingVisibleAfterEscape:afterEscape},null,2),contentType:'application/json'});
        }
        expect(errors).toEqual([]);
      }finally{
        const metrics=await page.evaluate(()=>({width:innerWidth,documentWidth:document.documentElement.scrollWidth})).catch(()=>null);
        await info.attach('route-diagnostic',{body:JSON.stringify({scenario:scenario.id,theme,size:size.id,ready,coverage:ready?(missing.size?'partial-api':'rendered'):'failed',url:page.url(),missingApi:[...missing],blocked:[...blocked],errors,metrics},null,2),contentType:'application/json'});
      }
    }finally{await context.close();}
  });
}
