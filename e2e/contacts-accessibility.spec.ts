import { expect, test } from '@playwright/test';

const fixture = '/e2e/fixtures/contacts-accessibility.html';
const contacts = [
  { id: 'alpha-fictif', prefix: '', first_name: 'Aline', last_name: 'Alpha', company_name: 'Société Alpha fictive', email: 'aline@example.test', email_work: 'aline@example.test', phone: '0100000001', phone_work: '0100000001', city: 'Ville A fictive', category: 'Entreprise', ca_amount: 250, notes: 'Note fictive' },
  { id: 'zeta-fictif', prefix: '', first_name: 'Zoé', last_name: 'Zeta', company_name: 'Société Zeta fictive', email: 'zoe@example.test', email_work: 'zoe@example.test', phone: '0100000002', phone_work: '0100000002', city: 'Ville Z fictive', category: 'Entreprise', ca_amount: 100 },
];

for (const theme of ['light', 'dark'] as const) {
  test.describe('Annuaire — ' + theme, () => {
    test.use({ locale: 'fr-FR', colorScheme: theme, serviceWorkers: 'block', reducedMotion: 'reduce' });

    test('tri, actions de fiche, navigation clavier et annulation', async ({ context, page, baseURL, isMobile }) => {
      test.setTimeout(60_000);
      if (!baseURL || !['localhost', '127.0.0.1'].includes(new URL(baseURL).hostname))
        throw new Error('Recette locale synthétique uniquement.');
      const origin = new URL(baseURL).origin;
      const writes: string[] = [];
      await context.routeWebSocket('**/*', ws => ws.close());
      await context.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (url.origin !== origin) return route.abort();
        if (!['GET', 'HEAD'].includes(route.request().method())) {
          writes.push(route.request().method() + ' ' + url.pathname);
          return route.fulfill({ status: 403 });
        }
        if (url.pathname === '/api/contacts') return route.fulfill({ json: contacts });
        if (url.pathname === '/api/contact-categories') return route.fulfill({ json: [{ id: 'cat-fictive', name: 'Entreprise' }] });
        if (url.pathname === '/api/contacts/alpha-fictif/projects') return route.fulfill({ json: [{ id: 'affaire-fictive', name: 'Affaire fictive', roles: [] }] });
        if (['/api/projects', '/api/tenders', '/api/invoices', '/api/mail/accounts', '/api/mail/links', '/api/mail/folder-links'].includes(url.pathname))
          return route.fulfill({ json: [] });
        if (url.pathname.startsWith('/api/')) return route.fulfill({ status: 501 });
        return route.continue();
      });
      await page.addInitScript(({ theme }) => {
        localStorage.setItem('i18nextLng', 'fr');
        localStorage.setItem('vite-ui-theme', theme);
      }, { theme });
      await page.setViewportSize(isMobile ? { width: 390, height: 844 } : { width: 1024, height: 768 });
      await page.goto(fixture + '?merge=1');
      const search = page.getByRole('textbox', { name: 'Rechercher des contacts' });
      await expect(search).toBeVisible({ timeout: 30_000 });
      await expect(page.getByRole('button', { name: 'Synchroniser avec Google Contacts' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Synchroniser via CardDAV' })).toBeVisible();
      const edit = page.getByRole('button', { name: 'Modifier Aline Alpha · Société Alpha fictive', exact: true });
      const remove = page.getByRole('button', { name: 'Supprimer Aline Alpha · Société Alpha fictive', exact: true });

      if (!isMobile) {
        const region = page.getByRole('region', { name: 'Tableau des contacts' });
        const header = region.getByRole('columnheader', { name: 'Nom', exact: true });
        const button = header.getByRole('button', { name: 'Nom' });
        const rows = region.getByRole('row').filter({ has: page.getByRole('cell', { name: /^(Alpha|Zeta)$/ }) });
        await expect(rows).toHaveCount(2);
        await expect(header).toHaveAttribute('aria-sort', 'ascending');
        await expect(rows.first()).toContainText('Alpha');
        await button.focus();
        await button.press('Enter');
        await expect(header).toHaveAttribute('aria-sort', 'descending');
        await expect(rows.first()).toContainText('Zeta');
        await button.press('Space');
        await expect(rows.first()).toContainText('Alpha');
        await expect(header).toHaveAttribute('aria-sort', 'ascending');
        await expect(button).toBeFocused();
        await region.focus();
        await expect(region).toBeFocused();
        await region.press('ArrowRight');
        await expect.poll(() => region.evaluate(el => el.scrollLeft)).toBeGreaterThan(0);
        const selection = region.getByRole('checkbox', { name: 'Sélectionner Aline Alpha · Société Alpha fictive' });
        await selection.check();
        await expect(selection).toBeChecked();
        await selection.uncheck();
      } else {
        const expand = page.getByRole('button', { name: 'Alpha Aline', exact: true });
        await expect(expand).toBeVisible();
        await expect(edit).toHaveCount(0);
        await expand.tap();
        await expect(edit).toBeVisible();
        await expect(edit.locator('xpath=ancestor::button')).toHaveCount(0);
      }

      for (const action of [edit, remove]) {
        await expect(action).toBeVisible();
        const box = (await action.boundingBox())!;
        expect(box.width).toBeGreaterThanOrEqual(44);
        expect(box.height).toBeGreaterThanOrEqual(44);
      }
      await edit.focus();
      await edit.press('Enter');
      const dialog = page.getByRole('dialog', { name: 'Modifier le contact' });
      await expect(dialog).toBeVisible();
      await expect(dialog.getByLabel('Prénom', { exact: true })).toHaveValue('Aline');
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await expect(edit).toBeFocused();

      await edit.press('Enter');
      await dialog.getByLabel('Prénom', { exact: true }).fill('Modification fictive');
      await page.keyboard.press('Escape');
      const discard = page.getByRole('alertdialog', { name: 'Abandonner la saisie ?' });
      await expect(discard).toBeVisible();
      await discard.getByRole('button', { name: 'Continuer la saisie' }).click();
      await expect(discard).toHaveCount(0);
      await expect(dialog.getByLabel('Prénom', { exact: true })).toHaveValue('Modification fictive');
      await page.keyboard.press('Escape');
      await discard.getByRole('button', { name: 'Abandonner', exact: true }).click();
      await expect(dialog).toHaveCount(0);
      await expect(edit).toBeFocused();

      await search.fill('Aline');
      await page.getByRole('button', { name: 'Détaillée', exact: true }).click();
      const list = page.getByRole('list', { name: 'Contacts', exact: true });
      const person = list.getByRole('button', { name: /Aline Alpha/ });
      await person.focus();
      await person.press('Enter');
      const heading = page.getByRole('heading', { name: 'Aline Alpha' });
      await expect(heading).toBeVisible();
      if (isMobile) await expect(heading).toBeFocused();
      const tabs = page.getByRole('tablist', { name: 'Rubriques de la fiche contact' });
      const overview = tabs.getByRole('tab', { name: 'Vue d’ensemble' });
      const projects = tabs.getByRole('tab', { name: 'Affaires', exact: true });
      const exchanges = tabs.getByRole('tab', { name: 'Échanges' });
      await expect(overview).toHaveAttribute('tabindex', '0');
      await expect(projects).toHaveAttribute('tabindex', '-1');
      await overview.focus();
      await overview.press('ArrowRight');
      await expect(projects).toBeFocused();
      await expect(projects).toHaveAttribute('aria-selected', 'true');
      const panel = page.getByRole('tabpanel', { name: 'Affaires' });
      await expect(panel.getByRole('link', { name: 'Affaire fictive' })).toBeVisible();
      await projects.press('End');
      await expect(exchanges).toBeFocused();
      await exchanges.press('Home');
      await expect(overview).toBeFocused();
      await expect(overview).toHaveAttribute('aria-selected', 'true');
      if (isMobile) {
        await page.getByRole('button', { name: 'Retour à la liste' }).press('Enter');
        await expect(person).toBeFocused();
      }
      expect(writes).toEqual([]);
      await test.info().attach('annuaire-' + theme, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });

      // Rendu sans capacité de fusion, sans prétendre tester les autorisations serveur.
      await page.goto(fixture + '?merge=0');
      await expect(page.getByRole('textbox', { name: 'Rechercher des contacts' })).toBeVisible();
      await page.getByRole('button', { name: 'Détaillée', exact: true }).click();
      await expect(page.getByRole('list', { name: 'Contacts', exact: true }).getByRole('button', { name: /Aline Alpha/ })).toBeVisible();
      await expect(page.getByRole('checkbox', { name: /^Sélectionner/ })).toHaveCount(0);
      expect(writes).toEqual([]);
    });
  });
}
