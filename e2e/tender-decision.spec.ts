import { test, expect } from '@playwright/test';

test.use({ locale: 'fr-FR' });

test('montre une fourchette, recalcule et respecte la décision du cabinet', async ({ page }) => {
  await page.route('**/api/tender-references?**', route => route.fulfill({ json: [{ name: 'École', client: 'Metz' }] }));
  await page.route('**/api/tender-partner-solicitations?**', route => route.fulfill({ json: [{ specialty_name: 'Structure', status: 'accepte' }] }));
  await page.route('**/api/tender-assessments/demo', route => {
    const data = route.request().postDataJSON();
    expect(data).toEqual({ ratings: { margin: 5, capacity: 5, proximity: 5 }, decision: 'pass', reason: 'Risque contractuel' });
    return route.fulfill({ json: data });
  });
  await page.goto('/e2e/fixtures/tender-decision.html');
  await expect(page.locator('summary')).toContainText('40–85 / 100');
  await page.locator('summary').click();
  for (const name of ['Rentabilité prévisionnelle', 'Disponibilité de l’équipe', 'Proximité géographique']) {
    await page.getByRole('combobox', { name }).selectOption('5');
  }
  await expect(page.locator('summary')).toContainText('85 / 100');
  await expect(page.locator('summary')).toContainText('Candidature recommandée');
  await page.getByRole('combobox', { name: 'Décision du cabinet' }).selectOption('pass');
  await page.getByRole('textbox').fill('Risque contractuel');
  await page.getByRole('button', { name: 'Enregistrer l’évaluation' }).click();
  await expect(page.getByRole('status')).toHaveText('Évaluation enregistrée');
  await expect(page.locator('summary')).toContainText('Ne pas répondre');
});
