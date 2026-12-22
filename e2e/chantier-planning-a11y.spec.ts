import { test, expect } from '@playwright/test';

const fixture = '/e2e/fixtures/chantier-planning.html';
const planning = {
  version: 1, hypotheses: [], genereLe: null,
  taches: [
    { id: 'installation', lotId: '', libelle: 'Installation fictive', debut: '2026-12-23', fin: '2026-12-29', avancement: 100, source: 'manuel' },
    { id: 'fondations', lotId: 'go', libelle: 'Fondations fictives', debut: '2026-12-30', fin: '2027-01-08', avancement: 40, source: 'manuel', dependencies: ['installation'] },
    { id: 'charpente', lotId: 'bois', libelle: 'Charpente fictive', debut: '2027-01-09', fin: '2027-01-15', avancement: 0, source: 'manuel', dependencies: ['fondations'] },
  ],
};

for (const theme of ['light', 'dark'] as const) {
  test.describe('Planning DET — ' + theme, () => {
    test.use({ locale: 'fr-FR', colorScheme: theme, serviceWorkers: 'block', reducedMotion: 'reduce' });

    test('cibles du lot, largeur au clavier et géométrie des liaisons', async ({ context, page, baseURL, isMobile }) => {
      if (!baseURL || !['localhost', '127.0.0.1'].includes(new URL(baseURL).hostname)) {
        throw new Error('Recette exclusivement locale et synthétique.');
      }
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
        if (url.pathname === '/api/projects/fixture/planning-chantier')
          return route.fulfill({ json: { available: true, planning, entreprises: {} } });
        if (url.pathname === '/api/milestones') return route.fulfill({ json: [] });
        if (url.pathname.startsWith('/api/')) return route.fulfill({ status: 501 });
        return route.continue();
      });
      await page.addInitScript(({ theme }) => {
        localStorage.setItem('i18nextLng', 'fr');
        localStorage.setItem('vite-ui-theme', theme);
      }, { theme });
      await page.setViewportSize(isMobile ? { width: 390, height: 844 } : { width: 1440, height: 900 });
      await page.goto(fixture);
      const region = page.getByRole('region', { name: 'Diagramme de Gantt du chantier' });
      const lot = region.locator('[data-planning-lot-id="go"]');
      const add = lot.getByRole('button', { name: 'Ajouter une tâche au lot 01', exact: true });
      const pdf = lot.getByRole('button', { name: 'Exporter le planning du lot 01 en PDF', exact: true });
      const toggle = lot.getByRole('button', { name: 'Lot 01 · Gros œuvre', exact: true });
      const separator = region.getByRole('separator', { name: 'Largeur des libellés' });
      await expect(add).toBeVisible({ timeout: 30_000 });
      await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /\bdark\b/ : /^(?!.*\bdark\b).*$/);

      await separator.focus();
      await separator.press('End');
      await expect(separator).toHaveAttribute('aria-valuenow', '560');
      await separator.press('Home');
      await expect(separator).toHaveAttribute('aria-valuenow', '140');
      await separator.press('ArrowLeft');
      await expect(separator).toHaveAttribute('aria-valuenow', '140');
      await separator.press('ArrowRight');
      await expect(separator).toHaveAttribute('aria-valuetext', '148 px');
      await expect(separator).toBeFocused();
      await separator.press('Home');

      // Cibles réellement mesurées à la largeur minimale des libellés.
      const checkGeometry = async () => {
        for (const id of ['general', 'go', 'bois']) {
          const header = region.locator('[data-planning-lot-id="' + id + '"]');
          const boxes = await header.locator('button').evaluateAll(nodes => nodes.map(n => {
            const b = n.getBoundingClientRect();
            const parent = n.closest('[data-planning-lot-id]')!.firstElementChild!.getBoundingClientRect();
            return { width: b.width, height: b.height, contained: b.left >= parent.left - 1 && b.right <= parent.right + 1 &&
              b.top >= parent.top - 1 && b.bottom <= parent.bottom + 1, left: b.left, top: b.top, right: b.right, bottom: b.bottom };
          }));
          expect(boxes.length).toBe(id === 'general' ? 2 : 3);
          for (const box of boxes) {
            expect(box.width).toBeGreaterThanOrEqual(44);
            expect(box.height).toBeGreaterThanOrEqual(44);
            expect(box.contained).toBe(true);
          }
          for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
            const a = boxes[i], b = boxes[j];
            expect(Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) *
              Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top))).toBe(0);
          }
        }
        // Le premier lien part du centre de la tâche Installation vers Fondations.
        const alignment = await region.evaluate(el => {
          const svg = el.querySelector('[data-planning-links]')!;
          const d = svg.querySelector(':scope > path')!.getAttribute('d')!;
          const y1 = Number(d.match(/^M[^,]+,(-?[\d.]+)/)![1]);
          const lastV = Array.from(d.matchAll(/V(-?[\d.]+)/g)).pop()!;
          const y2 = Number(lastV[1]);
          const centre = (id: string) => {
            const r = el.querySelector('[data-planning-task-id="' + id + '"]')!.getBoundingClientRect();
            return r.top + r.height / 2 - svg.getBoundingClientRect().top;
          };
          return [Math.abs(y1 - centre('installation')), Math.abs(y2 - centre('fondations'))];
        });
        expect(alignment.every(delta => delta <= 2)).toBe(true);
      };
      await checkGeometry();
      if (isMobile) {
        await page.setViewportSize({ width: 1024, height: 768 });
        await checkGeometry();
        await page.setViewportSize({ width: 390, height: 844 });
      }
      await expect(pdf).toBeEnabled();

      const row = region.locator('[data-planning-task-id="fondations"]');
      await toggle.focus();
      await toggle.press('Enter');
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');
      await expect(row).toHaveCount(0);
      await toggle.press('Space');
      await expect(toggle).toHaveAttribute('aria-expanded', 'true');
      await expect(row).toBeVisible();
      await expect(toggle).toBeFocused();

      // Appui réel sur écran tactile ou clic souris, puis ouverture au clavier.
      if (isMobile) await add.tap(); else await add.click();
      const dialog = page.getByRole('dialog', { name: 'Nouvelle tâche' });
      await expect(dialog.getByLabel('Lot', { exact: true })).toHaveValue('go');
      await dialog.getByRole('button', { name: 'Annuler', exact: true }).click();
      await expect(dialog).toHaveCount(0);
      await add.focus();
      await add.press('Enter');
      await expect(dialog).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await expect(add).toBeFocused();

      await page.reload();
      await expect(separator).toHaveAttribute('aria-valuenow', '140');
      await expect(row).toBeVisible();
      expect(writes).toEqual([]);
      await test.info().attach('planning-DET-' + theme, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
    });
  });
}
