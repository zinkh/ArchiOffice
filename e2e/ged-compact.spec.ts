import { test, expect } from '@playwright/test';
for (const theme of ['light','dark'] as const) {
  test('GED compact / '+theme, async ({browser,baseURL}, info) => {
    test.skip(info.project.name !== 'desktop-chromium','Matrice unique');
    test.setTimeout(120000);
    const origin = new URL(baseURL!).origin;
    for (const width of [360,768,1440]) {
      const context = await browser.newContext({viewport:{width,height:900},locale:'fr-FR',colorScheme:theme,serviceWorkers:'block'});
      const writes:string[] = [];
      try {
        await context.routeWebSocket('**/*',ws=>ws.close());
        await context.route('**/*',route=>{
          const req=route.request(),u=new URL(req.url());
          if(u.origin!==origin)return route.abort();
          if(!['GET','HEAD'].includes(req.method())){writes.push(req.method()+' '+u.pathname);return route.fulfill({status:403,json:{}});}
          if(u.pathname==='/api/projects')return route.fulfill({json:[{id:'a',name:'Affaire Alpha',project_code:'2600'}]});
          if(u.pathname==='/api/documents')return route.fulfill({json:[{id:'d1',name:'plan RDC.pdf',project_id:'a',phase:'PRO',category:'Autre',resource_type:'projects',version:1,file_url:'x',uploaded_by:'Test',uploaded_at:'2026-12-23T08:00:00Z'}]});
          if(u.pathname.startsWith('/api/'))return route.fulfill({json:[]});
          return route.continue();
        });
        await context.addInitScript(()=>localStorage.setItem('i18nextLng','fr'));
        const page=await context.newPage();
        await page.goto(origin+'/e2e/fixtures/ged.html');
        await page.evaluate(dark=>document.documentElement.classList.toggle('dark',dark),theme==='dark');
        await expect(page.getByRole('row',{name:/plan RDC/})).toBeVisible({timeout:30000});
        const nav=page.getByRole('navigation',{name:'Navigation des documents'});
        const phase=page.getByRole('combobox',{name:'Phase',exact:true});
        if(width<1024){
          const toggle=page.getByRole('button',{name:'Navigation des documents',exact:true});
          await expect(nav).toBeHidden();
          await toggle.click(); await expect(nav).toBeVisible();
          await toggle.click(); await expect(nav).toBeHidden();
          const filters=page.getByRole('button',{name:/^Filtres(?: \(actifs\))?$/});
          await expect(phase).toBeHidden();
          await filters.click(); await phase.selectOption('PRO');
          await filters.click(); await expect(phase).toBeHidden();
          await expect(filters).toHaveText('Filtres (actifs)');
          await filters.click(); await expect(phase).toHaveValue('PRO');
          await filters.click();
        }else{await expect(nav).toBeVisible();await expect(phase).toBeVisible();}
        const search=page.getByRole('searchbox',{name:'Recherche dans les documents'});
        await search.fill('plan');
        if(width<1024) await page.getByRole('button',{name:/^Filtres(?: \(actifs\))?$/}).click();
        await phase.selectOption('PRO');
        await info.attach('ged-filtres-actifs-'+theme+'-'+width,{body:await page.screenshot({fullPage:true}),contentType:'image/png'});
        await page.getByRole('button',{name:'Effacer les filtres',exact:true}).click();
        await expect(search).toHaveValue('plan');
        await expect(phase).toHaveValue('');
        await phase.selectOption('PRO');
        await page.getByRole('button',{name:'Effacer la recherche',exact:true}).click();
        await expect(search).toHaveValue('');
        await expect(phase).toHaveValue('PRO');
        await page.getByRole('button',{name:'Effacer les filtres',exact:true}).click();
        if(width<1024) await page.getByRole('button',{name:'Filtres',exact:true}).click();
        await expect(page.getByRole('region',{name:'Tableau des documents'})).toBeVisible();
        expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBe(0);
        expect(writes).toEqual([]);
        await info.attach('ged-'+theme+'-'+width,{body:await page.screenshot({fullPage:true}),contentType:'image/png'});
      }finally{await context.close();}
    }
  });
}
