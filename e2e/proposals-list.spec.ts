import { test, expect, type Page } from '@playwright/test';

test.use({ locale: 'fr-FR' });

const base = { created_at: '2026-12-01T10:00:00Z', client_id: '', archived_at: null };
const seed = () => [
  { ...base, id: 'p1', title: "Extension d'une maison", reference: 'DEVIS-2026-035', client_name: 'Client A', amount: 4800, status: 'Draft' },
  { ...base, id: 'p2', title: 'Réhabilitation de bureaux', reference: 'DEVIS-2026-034', client_name: 'Client B', amount: 25200, status: 'Sent', sent_at: '2026-12-20T10:00:00Z' },
  { ...base, id: 'p3', title: 'Permis de construire modificatif', reference: 'DEVIS-2026-030', client_name: 'Client C', amount: 2100, status: 'Accepted' },
];

async function open(page: Page, query = '') {
  const rows = seed();
  const actions: string[] = [];
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url());
    if (!url.pathname.startsWith('/api/')) return route.continue();
    if (url.pathname === '/api/proposals') return route.fulfill({ json: rows });
    if (url.pathname.endsWith('/follow-up')) {
      const { action } = route.request().postDataJSON();
      actions.push(action);
      const row = rows.find(r => url.pathname.includes(`/${r.id}/`))!;
      Object.assign(row, { archived_at: action === 'archive' ? '2026-12-24T10:00:00Z' : null });
      return route.fulfill({ json: row });
    }
    return route.fulfill({ json: url.pathname === '/api/settings' ? {} : [] });
  });
  await page.goto('/e2e/fixtures/proposals-list.html' + query);
  return actions;
}

test('archive une proposition depuis sa ligne, puis annule', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Tableau du bureau');
  const actions = await open(page);
  const row = page.getByRole('row').filter({ hasText: "Extension d'une maison" });
  const names = await row.getByRole('button').evaluateAll(all => all.map(b => b.getAttribute('aria-label')));
  expect(names.slice(-2)).toEqual(['Archiver la proposition', 'Supprimer le brouillon']);
  expect(names).not.toContain('Convertir en contrat MOE');

  const colors = await row.locator('.action-icon').evaluateAll(all => all.map(b => getComputedStyle(b).color));
  expect(new Set(colors).size).toBe(7);

  await row.getByRole('button', { name: 'Archiver la proposition' }).click();
  await expect(row).toHaveCount(0);
  await page.getByRole('button', { name: 'Annuler' }).click();
  await expect(row).toHaveCount(1);
  expect(actions).toEqual(['archive', 'restore']);
});

test('propose l’archivage sur téléphone', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'Liste repliée');
  await open(page);
  await page.getByText("Extension d'une maison").first().click();
  await expect(page.getByRole('button', { name: 'Archiver la proposition' }).first()).toBeVisible();
});
