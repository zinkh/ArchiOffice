import { test, expect } from '@playwright/test';

const title = 'Ouvrage synthétique — isolation acoustique et finitions avec désignation volontairement longue';
const articles = Array.from({ length: 32 }, (_, i) => ({
  id: 'ouvrage-' + i, designation: i === 0 ? title : 'Ouvrage synthétique ' + i,
  origine: 'saisie', unite: 'm²', prix_unitaire: 125 + i, favori: false, usage_count: 0,
  description: 'Description fictive', code: 'FICTIF', categorie: null, associes: [],
}));
const invoices = [
  { id: 'facture-a', project_id: 'projet-fictif', invoice_number: 'FICTIF-A', amount: 100, description: 'Facture de test A', due_date: '2026-01-01', status: 'Paid', invoice_type: 'standard' },
  { id: 'facture-b', project_id: 'projet-fictif', invoice_number: 'FICTIF-B', amount: 200, description: 'Facture de test B', due_date: '2026-02-01', status: 'Paid', invoice_type: 'standard' },
];
const fixtures: Record<string, unknown> = {
  '/api/invoices': invoices, '/api/projects': [{ id: 'projet-fictif', name: 'Affaire fictive' }],
  '/api/settings': { currency: 'EUR' }, '/api/contacts': [], '/api/health': { ok: true },
  '/api/zoho/status': { connected: false }, '/api/superpdp/status': { connected: false },
  '/api/chorus-pro/status': { connected: false },
  '/api/referentiels': {
    sfb: [], dtu: [], naf: [], dtuParCorpsEtat: {}, corpsEtatParDtu: {},
    corpsEtat: Array.from({ length: 24 }, (_, i) => ({ code: 'F' + i, famille: 'Famille fictive', libelle: 'Métier fictif ' + i, position: i })),
  },
  '/api/price-library': articles,
  '/api/price-library/repartition': { total: articles.length, clauses: 0, parCorpsEtat: {}, parDtu: {}, parOrigine: {} },
  '/api/price-library/ouvrage-0/prix': { observations: [], stats: { nombre: 0, min: null, max: null, mediane: null } },
};

for (const theme of ['light', 'dark'] as const) {
  test.describe('Tableaux et régions défilantes — ' + theme, () => {
    test.use({ colorScheme: theme, locale: 'fr-FR', serviceWorkers: 'block', reducedMotion: 'reduce' });

    test.beforeEach(async ({ context, baseURL }) => {
      if (!baseURL) throw new Error('URL locale requise');
      const base = new URL(baseURL);
      if (base.protocol !== 'http:' || !['localhost', '127.0.0.1'].includes(base.hostname)) throw new Error('URL externe interdite');
      await context.routeWebSocket('**/*', ws => ws.close());
      await context.route('**/*', route => {
        const req = route.request(), url = new URL(req.url());
        if (url.origin !== base.origin) return route.abort();
        if (!['GET', 'HEAD'].includes(req.method())) return route.fulfill({ status: 403, json: { error: 'Écriture interdite' } });
        if (url.pathname.startsWith('/api/')) {
          if (Object.hasOwn(fixtures, url.pathname)) return route.fulfill({ json: fixtures[url.pathname] });
          return route.fulfill({ status: 501, json: { error: 'API sans fixture' } });
        }
        return route.continue();
      });
      await context.addInitScript(({ origin, theme }) => {
        if (location.origin !== origin) return;
        localStorage.setItem('i18nextLng', 'fr');
        localStorage.setItem('vite-ui-theme', theme);
      }, { origin: base.origin, theme });
    });

    test('Factures : tri annoncé, groupe et liste activables au clavier', async ({ page }) => {
      await page.setViewportSize({ width: 1024, height: 768 });
      await page.goto('/e2e/fixtures/table-accessibility.html?screen=invoices');
      const region = page.getByRole('region', { name: 'Factures' });
      const group = region.getByRole('button', { name: /Affaire fictive/ });
      await expect(group).toHaveAttribute('aria-expanded', 'false');
      await region.focus();
      await expect(region).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(region.getByRole('button', { name: 'Facture / Projet' })).toBeFocused();
      await group.focus();
      await page.keyboard.press('Enter');
      await expect(group).toHaveAttribute('aria-expanded', 'true');
      await expect(region.getByText('FICTIF-B', { exact: true })).toBeVisible();
      await page.keyboard.press('Space');
      await expect(group).toHaveAttribute('aria-expanded', 'false');
      await expect(region.getByText('FICTIF-B', { exact: true })).toHaveCount(0);

      await page.getByRole('button', { name: 'Vue liste' }).press('Enter');
      const amount = region.getByRole('button', { name: 'Montant' });
      const header = region.getByRole('columnheader', { name: 'Montant' });
      await amount.press('Enter');
      await expect(header).toHaveAttribute('aria-sort', 'ascending');
      await expect(region.getByRole('row').nth(1)).toContainText('FICTIF-A');
      await amount.press('Space');
      await expect(header).toHaveAttribute('aria-sort', 'descending');
      await expect(region.getByRole('row').nth(1)).toContainText('FICTIF-B');
      await expect(region.locator('[aria-sort]')).toHaveCount(1);
    });

    test('Accordéon mobile : action indépendante et état déplié annoncé', async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto('/e2e/fixtures/table-accessibility.html?screen=accordion');
      const toggle = page.getByRole('button', { name: 'Ligne fictive' });
      const action = page.getByRole('button', { name: 'Action fictive' });
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');
      await expect(toggle.getByRole('button')).toHaveCount(0);
      await toggle.focus();
      await page.keyboard.press('Tab');
      await expect(action).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(page.locator('output')).toHaveText('1');
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');
      await toggle.press('Space');
      await expect(toggle).toHaveAttribute('aria-expanded', 'true');
      await expect(page.getByText('Détail fictif')).toBeVisible();
      await action.press('Enter');
      await expect(page.locator('output')).toHaveText('2');
      await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    });

    test('Bibliothèque : défilement clavier, sélection et fiche lisible sur trois formats', async ({ page }) => {
      await page.setViewportSize({ width: 1024, height: 768 });
      await page.goto('/e2e/fixtures/table-accessibility.html?screen=library');
      const nav = page.getByRole('navigation', { name: "Corps d'état (FFB)" });
      const list = page.getByRole('region', { name: 'Liste des articles' });
      const detail = page.getByRole('region', { name: 'Fiche de l’article' });
      const select = list.getByRole('button', { name: /^Ouvrage synthétique —/ });
      const favorite = list.getByRole('button', { name: 'Favori : ' + title });
      await expect(select).toBeVisible();
      await expect(nav.getByRole('button', { name: 'Famille fictive' })).toHaveAttribute('aria-expanded', 'true');
      await nav.focus();
      await expect(nav).toBeFocused();
      await list.focus();
      await expect(list).toBeFocused();
      await expect.poll(() => list.evaluate(el => el.scrollHeight - el.clientHeight)).toBeGreaterThan(0);
      await page.keyboard.press('End');
      await expect.poll(() => list.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
      await select.focus();
      await expect(select).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(select).toHaveAttribute('aria-current', 'true');
      await expect(favorite).toHaveAttribute('aria-pressed', 'false');
      await page.keyboard.press('Tab');
      await expect(favorite).toBeFocused();
      await detail.focus();
      await expect(detail).toBeFocused();
      const heading = detail.getByRole('heading', { name: title, exact: true });
      await expect(heading).toBeVisible();
      for (const width of [1024, 390, 1440]) {
        await page.setViewportSize({ width, height: 844 });
        await heading.scrollIntoViewIfNeeded();
        await expect.poll(() => heading.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
        await expect.poll(() => detail.evaluate(el => el.clientWidth)).toBeGreaterThan(280);
        await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
        await expect(heading).toBeInViewport();
      }
    });

    test('Bilan AO : région nommée et défilement horizontal au clavier', async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto('/e2e/fixtures/table-accessibility.html?screen=stats');
      await page.getByText(/Bilan commercial du cabinet/).press('Enter');
      await page.getByLabel('Regrouper par').selectOption('client');
      const region = page.getByRole('region', { name: 'Bilan commercial du cabinet' });
      await expect(region.getByRole('table')).toBeVisible();
      await region.focus();
      await expect(region).toBeFocused();
      await expect.poll(() => region.evaluate(el => el.scrollWidth - el.clientWidth)).toBeGreaterThan(0);
      await page.keyboard.press('ArrowRight');
      await expect.poll(() => region.evaluate(el => el.scrollLeft)).toBeGreaterThan(0);
    });
  });
}
