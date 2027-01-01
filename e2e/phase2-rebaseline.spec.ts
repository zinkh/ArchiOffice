import { test, expect } from '@playwright/test';
const NOW = new Date('2026-12-30T12:00:00+01:00').getTime();
const NAMES = ['Plan RDC.pdf', 'Plan R+1.pdf', 'Façades.pdf', 'Coupes.pdf', 'Notice.docx'];
const common = { kind: 'activity', user_id: 'u1', user_name: 'Alice Martin', likes_count: 0, liked: false, comments: [], comments_count: 0 };
const feed = () => [
  ...NAMES.map((name, i) => ({
    ...common, id: `d${i}`, action: `Ajout du document "${name}"`, target: name, target_id: `doc${i}`, target_type: 'document',
    category: 'Documents', project_id: 'p1', project_name: 'Groupe scolaire', created_at: new Date(NOW - (i + 3) * 60_000).toISOString(), unread: i < 4,
  })),
  { ...common, id: 'c1', user_id: 'u2', user_name: 'Bruno Leroy', action: 'Création du contact "Bureau d\'études A"', target: "Bureau d'études A", target_id: 'k1',
    target_type: 'contact', category: 'Contacts', created_at: new Date(NOW - 3_600_000).toISOString(), unread: false },
  { ...common, id: 'm1', kind: 'post', user_id: 'u2', user_name: 'Bruno Leroy', content: 'Les plans sont à relire avant jeudi.', category: 'Messages',
    created_at: new Date(NOW - 7_200_000).toISOString(), unread: false,
    comments: [{ id: 'co1', user_name: 'Alice Martin', content: 'Je m’en occupe.', created_at: new Date(NOW - 7_000_000).toISOString() }], comments_count: 1 },
];


const base = { client: '', status: 'Draft', value: 0, notes: '', type: 'MAPA', specialties_list: [] };
const tenders = [
  { ...base, id: 'ecole', title: "Rénovation d'un groupe scolaire", client: 'Commune A', submission_deadline: '2026-12-28T12:00' },
  { ...base, id: 'mairie', title: "Extension d'une mairie", client: 'Commune B', submission_deadline: '2027-01-18T17:00' },
  { ...base, id: 'thermes', title: "Mise en sécurité d'une halle", submission_deadline: '2026-09-28' },
  { ...base, id: 'logements', title: 'Construction de 36 logements locatifs', client: 'Logement social', submission_deadline: '' },
];


const projects = [
  { id: 'a', project_code: '2529', name: 'Affaire Alpha' }, { id: 'b', project_code: '2607', name: 'Affaire Beta' },
  { id: 'c', project_code: '2419', name: 'Affaire Gamma' }, { id: 'z', project_code: '1901', name: 'Affaire close', archived_at: '2026-01-01' },
];
const doc = (id: string, name: string, over = {}) => ({
  id, name, project_id: null, phase: null, category: 'Autre', resource_type: 'projects', resource_id: null, version: 1,
  file_url: 'x', uploaded_by: 'Test', uploaded_at: '2026-12-23T08:00:00Z', ...over,
});

const proposalBase = { created_at: '2026-12-01T10:00:00Z', client_id: '', archived_at: null };
const seed = () => [
  { ...proposalBase, id: 'p1', title: "Extension d'une maison", reference: 'DEVIS-2026-035', client_name: 'Client A', amount: 4800, status: 'Draft' },
  { ...proposalBase, id: 'p2', title: 'Réhabilitation de bureaux', reference: 'DEVIS-2026-034', client_name: 'Client B', amount: 25200, status: 'Sent', sent_at: '2026-12-20T10:00:00Z' },
  { ...proposalBase, id: 'p3', title: 'Permis de construire modificatif', reference: 'DEVIS-2026-030', client_name: 'Client C', amount: 2100, status: 'Accepted' },
];


for (const scene of ['notifications','feed-widget','tender-dashboard','ged','proposals-list','project-navigation'] as const) {
 for (const theme of ['light','dark'] as const) {
  test(scene + ' / ' + theme + ' / diagnostic', async ({ browser, baseURL }, info) => {
   test.skip(info.project.name !== 'desktop-chromium', 'Viewport matrix runs once');
   test.setTimeout(120000);
   if (!baseURL || !['127.0.0.1','localhost'].includes(new URL(baseURL).hostname)) throw new Error('Local only');
   const origin = new URL(baseURL).origin;
   for (const [size,viewport] of Object.entries({desktop:{width:1440,height:900},tablet:{width:768,height:1024},mobile:{width:360,height:800}})) {
    const context = await browser.newContext({viewport,locale:'fr-FR',timezoneId:'Europe/Paris',colorScheme:theme,serviceWorkers:'block',reducedMotion:'reduce'});
    try {
     const unknown = new Set<string>(); const writes = new Set<string>(); const errors: string[] = [];
     await context.routeWebSocket('**/*',ws=>ws.close());
     await context.route('**/*',route=>{
      const req=route.request(), url=new URL(req.url());
      if(url.origin!==origin) return route.abort();
      if(!['GET','HEAD'].includes(req.method())) {writes.add(req.method()+' '+url.pathname);return route.fulfill({status:403});}
      if(url.pathname==='/api/projects') return route.fulfill({json:projects});
      if(url.pathname==='/api/documents') return route.fulfill({json:[doc('d1','devis chauffage.pdf'),doc('d2','fiche technique.pdf'),doc('d3','cerfa.pdf'),doc('d4','plan RDC.pdf',{project_id:'b',phase:'PRO'})]});
      if(url.pathname==='/api/proposals') return route.fulfill({json:seed()});
      if(url.pathname==='/api/settings') return route.fulfill({json:{}});
      if(url.pathname==='/api/feed') return route.fulfill({json:feed()});
      if(url.pathname==='/api/tenders') return route.fulfill({json:tenders});
      if(url.pathname==='/api/milestones') return route.fulfill({json:[{id:'visite',tender_id:'mairie',title:'Visite du site',due_date:'2027-01-06T14:30',completed:false}]});
      if(url.pathname==='/api/tender-partner-solicitations') return route.fulfill({json:[{id:'1',tender_id:'ecole',status:'sollicite'},{id:'2',tender_id:'mairie',status:'accepte'}]});
      if(url.pathname.startsWith('/api/')) {unknown.add(url.pathname);return route.fulfill({json:[]});}
      return route.continue();
     });
     // addInitScript peut s'exécuter avant la création de documentElement.
     // Les fixtures appliquent le thème via leurs paramètres ou ThemeProvider.
     await context.addInitScript(theme=>{localStorage.setItem('i18nextLng','fr');localStorage.setItem('vite-ui-theme',theme);},theme);
     const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
     await page.clock.setFixedTime(new Date('2026-12-30T12:00:00+01:00'));
     const path=scene==='feed-widget'?'notifications.html':scene+'.html';
     const params=new URLSearchParams();if(theme==='dark')params.set('dark','1');if(scene==='feed-widget')params.set('widget','1');
     await page.goto(origin+'/e2e/fixtures/'+path+(scene==='proposals-list'&&theme==='dark'?'?dark':'?'+params));
     if(scene==='tender-dashboard') await expect(page.getByRole('heading',{name:'Échéances à venir'})).toBeVisible();
     else if(scene==='project-navigation') {
       await expect(page.getByRole('heading',{name:'Navigation des affaires — scène synthétique'})).toBeVisible();
       await expect(page.locator('nav:visible').first()).toBeVisible();
       await expect(page.locator('nav:visible').getByText(/Réhabilitation du groupe scolaire/).first()).toBeVisible();
     }
     else if(scene==='ged') await expect(page.getByText('devis chauffage.pdf',{exact:true}).first()).toBeVisible();
     else if(scene==='proposals-list') await expect(page.getByText("Extension d'une maison",{exact:true}).filter({visible:true}).first()).toBeVisible();
     else await expect(page.getByText('Alice Martin a ajouté 5 documents au projet Groupe scolaire')).toBeVisible();
     await page.evaluate(()=>document.fonts.ready);
     const metrics=await page.evaluate(()=>({viewport:innerWidth,documentWidth:document.documentElement.scrollWidth,overflow:Math.max(0,document.documentElement.scrollWidth-innerWidth),dark:document.documentElement.classList.contains('dark'),height:document.documentElement.scrollHeight,smallControls:[...document.querySelectorAll('button,a,input,select')].filter(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&(r.width<24||r.height<24)}).length}));
     const name=scene+'-'+theme+'-'+size;
     await info.attach(name,{body:await page.screenshot({fullPage:true,animations:'disabled'}),contentType:'image/png'});
     await info.attach(name+'-metrics',{body:JSON.stringify({metrics,unknown:[...unknown],writes:[...writes],errors},null,2),contentType:'application/json'});
     expect.soft(metrics.dark, name+' : thème').toBe(theme==='dark');
     expect.soft(metrics.overflow, name+' : débordement horizontal du document').toBe(0);
     expect.soft(writes.size, name+' : requêtes d’écriture interceptées').toBe(0);
     expect.soft(errors, name+' : erreurs JavaScript').toEqual([]);
    } finally {await context.close();}
   }
  });
 }
}
