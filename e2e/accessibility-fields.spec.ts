import { test, expect } from '@playwright/test';

for (const theme of ['light','dark'] as const) {
  test.describe('Champs accessibles — ' + theme, () => {
    test.use({colorScheme:theme,locale:'fr-FR',serviceWorkers:'block'});
    test.beforeEach(async ({context,baseURL}) => {
      if (!baseURL) throw new Error('URL locale requise');
      const base = new URL(baseURL);
      if (base.protocol !== 'http:' || !['localhost','127.0.0.1'].includes(base.hostname)) throw new Error('URL externe interdite');
      await context.routeWebSocket('**/*',ws=>ws.close());
      await context.route('**/*',route=>{
        const req=route.request(), url=new URL(req.url());
        if (url.origin!==base.origin) return route.abort();
        if (!['GET','HEAD'].includes(req.method())) return route.fulfill({status:403,json:{error:'Écriture interdite'}});
        if (url.pathname.startsWith('/api/')) return route.fulfill({status:501,json:{error:'API sans fixture'}});
        return route.continue();
      });
      await context.addInitScript(({origin,theme})=>{
        if (location.origin!==origin) return;
        localStorage.setItem('i18nextLng','fr');
        localStorage.setItem('vite-ui-theme',theme);
      },{origin:base.origin,theme});
    });

    test('Connexion : champs liés aux libellés visibles', async ({page})=>{
      await page.goto('/login');
      await expect(page.getByLabel('Courriel',{exact:true})).toBeVisible({timeout:30000});
      await expect(page.getByLabel('Mot de passe',{exact:true})).toBeVisible();
    });

    test('Honoraires : chaque cellule nomme la mission et la colonne',async ({page})=>{
      await page.goto('/e2e/fixtures/fee-accessibility.html');
      for (const mission of ['Esquisse fictive','Projet fictif']) {
        await expect(page.getByRole('textbox',{name:'Désignation — '+mission,exact:true})).toBeVisible();
        for (const col of ['Montant HT','Rel %','Architecte (%)','Structure fictive (%)']) {
          await expect(page.getByRole('spinbutton',{name:col+' — '+mission,exact:true})).toBeVisible();
        }
      }
      const amount=page.getByRole('spinbutton',{name:'Montant HT — Esquisse fictive'});
      await amount.fill('1200');
      await amount.press('Tab');
      await expect(amount).toHaveValue('1200');
    });
  });
}
