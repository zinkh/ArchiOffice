import { expect, test } from '@playwright/test';

const fixture = '/e2e/fixtures/pro-det-accessibility.html';

for (const theme of ['light', 'dark'] as const) {
  test.describe('PRO / DET — ' + theme, () => {
    test.use({ colorScheme: theme, locale: 'fr-FR', serviceWorkers: 'block', reducedMotion: 'reduce' });

    test.beforeEach(async ({ context, page, baseURL }) => {
      if (!baseURL || !['localhost', '127.0.0.1'].includes(new URL(baseURL).hostname)) {
        throw new Error('Cette recette doit utiliser un serveur local avec des données synthétiques.');
      }
      const origin = new URL(baseURL).origin;
      await context.routeWebSocket('**/*', ws => ws.close());
      await context.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (url.origin !== origin) return route.abort();
        if (!['GET', 'HEAD'].includes(route.request().method())) return route.fulfill({ status: 403 });
        if (url.pathname === '/api/settings') return route.fulfill({ json: {} });
        if (url.pathname === '/api/projects/affaire-fictive/observations') return route.fulfill({ json: [{
          id: 'obs-fictive', project_id: 'affaire-fictive', number: 1, texte: 'Observation fictive',
          statut: 'À faire', type: 'observation', urgence: 'normal', photos: [], report_ids: [],
          reponse: 'Réponse fictive',
        }] });
        if (url.pathname.startsWith('/api/')) return route.fulfill({ status: 501 });
        return route.continue();
      });
      await page.addInitScript(({ theme }) => {
        localStorage.setItem('i18nextLng', 'fr');
        localStorage.setItem('vite-ui-theme', theme);
      }, { theme });
      // Vérifier les vrais tableaux même dans un projet Playwright à petit écran.
      await page.setViewportSize({ width: 1100, height: 768 });
    });

    for (const [view, name] of [
      ['dpgf', 'Tableau du DPGF'], ['dqe', 'Tableau du DQE'], ['estimation', 'Tableau de l’estimation'],
    ] as const) {
      test(view + ' : édition clavier, calcul et annulation', async ({ page }) => {
        await page.goto(fixture + '?view=' + view);
        const region = page.getByRole('region', { name });
        const row = region.locator('[data-search-id="ligne-0"]');
        const cell = row.getByRole('button', { name: /^Modifier Quantité/ });
        const input = row.getByRole('textbox', { name: 'Quantité' });
        const state = page.getByTestId('fixture-state');
        await expect(state).toHaveText('2|20|0');
        await expect(region.getByRole('columnheader').first()).toHaveAttribute('scope', 'col');
        await cell.focus();
        await cell.press('Enter');
        await expect(input).toBeFocused();
        await input.fill('3');
        await input.press('Enter');
        await expect(cell).toBeFocused();
        await expect(state).toHaveText('3|30|1');
        await cell.press('Space');
        await expect(input).toBeFocused();
        await input.fill('9');
        await input.press('Escape');
        await expect(cell).toBeFocused();
        await expect(state).toHaveText('3|30|1');

        const structure = page.getByRole('navigation', { name: 'Structure' });
        const toggle = structure.getByRole('button', { name: 'Déplier ou replier le lot 01', exact: true });
        await toggle.focus();
        await toggle.press('Enter');
        await expect(toggle).toHaveAttribute('aria-expanded', 'false');
        await expect(row).toHaveCount(0);
        await toggle.press('Space');
        await expect(toggle).toHaveAttribute('aria-expanded', 'true');
        await expect(row).toBeVisible();
        await expect(state).toHaveText('3|30|1');
        if (view === 'estimation') {
          const selection = row.getByRole('button', { name: 'Sélectionner 01.1.1' });
          await selection.press('Enter');
          await expect(selection).toHaveAttribute('aria-pressed', 'true');
          await expect(state).toHaveText('3|30|1');
        }
        await region.focus();
        await expect(region).toBeFocused();
        await region.press('PageDown');
        await expect.poll(() => region.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
      });
    }

    test('BPU : prix accessibles sans exposer les quantités du DQE', async ({ page }) => {
      await page.goto(fixture + '?view=bpu');
      const region = page.getByRole('region', { name: 'Tableau du BPU' });
      const row = region.locator('[data-search-id="ligne-0"]');
      await expect(row.getByRole('button', { name: /^Modifier Quantité/ })).toHaveCount(0);
      const price = row.getByRole('button', { name: /^Modifier P\.U\. HT/ });
      await price.press('Enter');
      await expect(row.getByRole('textbox', { name: 'P.U. HT' })).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(price).toBeFocused();
      await expect(page.getByTestId('fixture-state')).toHaveText('2|20|0');
    });

    test('DET : largeur de colonne, bornes, conservation et réponse', async ({ page }) => {
      await page.goto(fixture + '?view=observations');
      const region = page.getByRole('region', { name: 'Tableau des observations' });
      await expect(region.getByPlaceholder('Saisir une observation...')).toHaveValue('Observation fictive');
      const resize = region.getByRole('separator', { name: 'Largeur de la colonne Observation' });
      await expect(resize).toHaveAttribute('aria-valuenow', '520');
      await resize.focus();
      await resize.press('ArrowRight');
      await expect(resize).toHaveAttribute('aria-valuenow', '540');
      await expect(resize).toBeFocused();
      await page.reload();
      await expect(resize).toHaveAttribute('aria-valuenow', '540');
      for (let i = 0; i < 19; i++) await resize.press('ArrowLeft');
      await expect(resize).toHaveAttribute('aria-valuenow', '200');
      await resize.press('Home');
      await expect(resize).toHaveAttribute('aria-valuenow', '520');
      const expand = region.getByRole('button', { name: 'Déplier la réponse' }).first();
      await expand.press('Enter');
      await expect(region.getByLabel('Réponse', { exact: true })).toHaveValue('Réponse fictive');
    });
  });
}
