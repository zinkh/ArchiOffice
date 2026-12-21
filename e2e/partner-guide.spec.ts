import { test, expect } from '@playwright/test';

test.use({ locale: 'fr-FR' });

test('préremplit sans envoi et distingue une autre équipe sur le même lot', async ({ page }) => {
  const writes: string[] = [];
  await page.route('**/api/**', route => {
    const req = route.request();
    if (new URL(req.url()).searchParams.get('view') === 'history') {
      return route.fulfill({ json: [{ contact: 'b', specialty: 'structure', total: 4, won: 2, buyer: 1, similar: 3 }] });
    }
    writes.push(new URL(req.url()).pathname);
    return route.fulfill({ json: { success: true } });
  });
  await page.goto('/e2e/fixtures/partner-guide.html');
  await expect(page.getByText('BET B', { exact: true })).toBeVisible();
  await expect(page.getByText(/4 dossiers · 2 gagnés/)).toBeVisible();
  await page.getByRole('button', { name: 'Préremplir la sollicitation' }).click();
  await expect(page.locator('output')).toHaveText('Structure/b');
  expect(writes).toEqual([]);
  const select = page.getByRole('combobox', { name: 'Autre équipe sur cette consultation' });
  await select.selectOption('same_lot');
  await expect(page.getByRole('alert')).toContainText('BET A');
  await select.selectOption('other_lot');
  await expect(page.getByText(/Autre lot déclaré/)).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(writes).toEqual(Array(2).fill('/api/tender-partner-solicitations/s1'));
});
