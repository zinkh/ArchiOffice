import { test, expect } from '@playwright/test';

for (const theme of ['light','dark'] as const) {
  test.describe('Fenêtres accessibles — ' + theme, () => {
    test.use({colorScheme:theme,locale:'fr-FR',serviceWorkers:'block',reducedMotion:'reduce'});
    test.beforeEach(async ({context,baseURL,page}) => {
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
      await page.goto('/e2e/fixtures/modal-accessibility.html');
    });

    test('Tab et Maj+Tab restent dans la modale, Échap rend le focus',async ({page})=>{
      const trigger=page.getByRole('button',{name:'Ouvrir la fiche fictive'});
      await trigger.focus();
      await trigger.press('Enter');
      const modal=page.getByRole('dialog',{name:'Fiche fictive'});
      const close=modal.getByRole('button',{name:'Fermer',exact:true});
      const field=modal.getByRole('textbox',{name:'Intitulé'});
      const last=modal.getByRole('button',{name:'Terminer'});
      await expect(modal).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(close).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(field).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(last).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(close).toBeFocused();
      await page.keyboard.press('Shift+Tab');
      await expect(last).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(modal).toHaveCount(0);
      await expect(trigger).toBeFocused();
    });

    test('confirmation de perte : Échap ne ferme que la confirmation',async ({page})=>{
      const trigger=page.getByRole('button',{name:'Ouvrir la fiche modifiée'});
      await trigger.focus();
      await trigger.press('Enter');
      const modal=page.getByRole('dialog',{name:'Fiche fictive'});
      const close=modal.getByRole('button',{name:'Fermer',exact:true});
      await close.focus();
      await page.keyboard.press('Enter');
      const alert=page.getByRole('alertdialog',{name:'Abandonner la saisie ?'});
      const keep=alert.getByRole('button',{name:'Continuer la saisie'});
      const discard=alert.getByRole('button',{name:'Abandonner',exact:true});
      await expect(keep).toBeFocused();
      await page.keyboard.press('Shift+Tab');
      await expect(discard).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(keep).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(alert).toHaveCount(0);
      await expect(modal).toBeVisible();
      await expect(close).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(alert).toBeVisible();
      await discard.click();
      await expect(modal).toHaveCount(0);
      await expect(trigger).toBeFocused();
    });

    test('portails historiques imbriqués : focus, boucle et restitution', async ({page}) => {
      const trigger = page.getByRole('button', {name:'Ouvrir chantier fictif'});
      await trigger.focus();
      await trigger.press('Enter');
      const parent = page.getByRole('dialog', {name:'Chantier fictif'});
      await expect(parent).toBeFocused();
      const opener = parent.getByRole('button', {name:'Ouvrir choix fictif'});
      await opener.focus();
      await opener.press('Enter');
      const sheet = page.getByRole('dialog', {name:'Choix fictif'});
      const a = sheet.getByRole('button', {name:'Option A'});
      const b = sheet.getByRole('button', {name:'Option B'});
      await expect(b).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(a).toBeFocused();
      await page.keyboard.press('Shift+Tab');
      await expect(b).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(sheet).toHaveCount(0);
      await expect(opener).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(parent).toHaveCount(0);
      await expect(trigger).toBeFocused();
    });

    test('enregistrement : Échap et Tab ne quittent pas la modale occupée',async ({page})=>{
      const trigger=page.getByRole('button',{name:'Ouvrir la fiche occupée'});
      await trigger.focus();
      await trigger.press('Enter');
      const modal=page.getByRole('dialog',{name:'Fiche fictive'});
      await expect(modal).toBeFocused();
      await expect(modal.getByRole('button',{name:'Fermer',exact:true})).toBeDisabled();
      await page.keyboard.press('Tab');
      await expect(modal).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(modal).toBeVisible();
    });
  });
}
