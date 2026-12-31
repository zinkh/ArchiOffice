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
  effectif_total:6,attendance:[],lot_tracking:[],meetingNotes:'Vérifier la coordination des entreprises.'};
const dpgf = {id:'dpgf-fictif',projectId:id,titre:'DPGF fictif',version:'1.0',dateCreation:'2026-08-01',statut:'draft',TVA:20,totalHT:960,totalTTC:1152,
  multiBatiments:false,lots:lots.map(l=>({id:'doc-'+l.id,projectLotId:l.id,numero:l.lot_number,titre:l.lot_title,sousTotal:480,chapitres:[{
    id:'chap-'+l.id,numero:l.lot_number+'.1',titre:'Travaux',lignes:Array.from({length:4},(_,i)=>({id:l.id+'-'+i,numero:l.lot_number+'.1.'+(i+1),designation:'Ouvrage fictif '+(i+1),type:'ouvrage',unite:'m²',quantite:2,prixUnitaire:60,prixTotal:120}))}]}))};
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
  ['/api/projects/'+id+'/reports']:[report],['/api/projects/'+id+'/phase-history']:[{phase:'DET',entered_at:'2026-11-01T08:00:00Z',exited_at:null}],
  '/api/open-items':{[id]:{type:'remarques',count:5}},
  ['/api/projects/'+id+'/time-by-phase']:{by_phase:{PRO:{hours:140,billableHours:128,costCents:840000},ACT:{hours:42,billableHours:36,costCents:252000},DET:{hours:105,billableHours:90,costCents:630000}},unrated_user_ids:[],costs_available:true},
  '/api/team':teams, '/api/contrats_moe':[contract], '/api/invoices':invoices, '/api/milestones':milestones,
  '/api/referentiels':{corpsEtat:[]},'/api/tva':tvaView,
};
const listPaths = [
  '/api/contacts','/api/project_categories','/api/tenders','/api/notes_honoraires','/api/ordres_de_service','/api/avenants_moe',
  '/api/visas','/api/receptions','/api/reserves','/api/gpa_reserves','/api/permits','/api/rfis','/api/plans','/api/tasks','/api/documents',
  '/api/reunions','/api/meetings','/api/courriers','/api/phone-calls','/api/mail/accounts','/api/mail/links','/api/mail/folder-links',
  '/api/team/join-requests','/api/marches-entreprises/'+id,'/api/reports/cr-fictif/observations','/api/reports/cr-fictif/notes',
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
      let withNote=false;
      try {
        await context.routeWebSocket('**/*',ws=>ws.close());
        await context.route('**/*',route=>{
          const req=route.request(), url=new URL(req.url());
          if(url.origin!==origin){external.add(url.origin);return route.abort();}
          if(!['GET','HEAD'].includes(req.method())){writes.add(req.method()+' '+url.pathname);return route.fulfill({status:403,json:{error:'Lecture seule - fixture'}});}
          if(url.pathname==='/api/notes_honoraires' && withNote)return route.fulfill({json:[auditNote]});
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
