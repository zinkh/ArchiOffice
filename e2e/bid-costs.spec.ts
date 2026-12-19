import { test, expect } from '@playwright/test';

test.use({ locale: 'fr-FR' });

test('conserve les coûts après échec et actualise les motifs de rejet', async ({ page }) => {
  let calls = 0;
  await page.route('**/api/tenders/demo/bid-costs', route => {
    expect(route.request().method()).toBe('PUT');
    expect(route.request().postDataJSON()).toEqual({ hours: 2, rate: 45, expenses: 0, reason: 'price', fees: null });
    return route.fulfill(++calls === 1 ? { status: 400, json: { error: 'test' } } : { json: { success: true } });
  });
  await page.goto('/e2e/fixtures/tender-follow-up.html?cost');
  await page.getByLabel('Heures consacrées').fill('2');
  await page.getByLabel('Coût moyen').fill('45');
  await page.getByLabel('Frais directs').fill('0');
  await page.getByRole('combobox').selectOption('price');
  await page.getByRole('button').click();
  await expect(page.getByRole('alert')).toBeVisible();
  await page.getByRole('button').click();
  await expect(page.getByRole('status')).toBeVisible();
  await page.locator('summary').click();
  await expect(page.locator('details')).toContainText('Prix · 1');
  await expect(page.locator('details')).toContainText('90,00');
});
