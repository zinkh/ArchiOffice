import { test, expect } from '@playwright/test';

test.use({ locale: 'fr-FR' });

test('reclasse une candidature et conserve la note après une erreur puis un rechargement', async ({ page }) => {
  const categories: Array<string | null> = [];
  const notes: object[] = [];
  let attempts = 0;
  await page.route('**/api/tenders/demo/category', route => {
    expect(route.request().method()).toBe('PUT');
    categories.push(route.request().postDataJSON().category);
    return route.fulfill({ json: { success: true } });
  });
  await page.route('**/api/tender-activity-notes*', route => {
    const req = route.request();
    if (req.method() === 'GET') {
      expect(new URL(req.url()).searchParams.get('tender_id')).toBe('demo');
      return route.fulfill({ json: notes });
    }
    expect(req.method()).toBe('POST');
    expect(req.postDataJSON()).toEqual({ tender_id: 'demo', content: 'Relancer le BET' });
    if (++attempts === 1) return route.fulfill({ status: 503, json: { error: 'Indisponible' } });
    const note = { ...req.postDataJSON(), id: '1', author_name: 'Test', created_at: '2026-01-02T10:00:00Z' };
    notes.push(note);
    return route.fulfill({ status: 201, json: note });
  });
  await page.goto('/e2e/fixtures/tender-follow-up.html');
  const select = page.getByRole('combobox');
  await expect(select.locator('option:checked')).toContainText('Enseignement');
  await select.selectOption('sports');
  await expect(select).toHaveValue('sports');
  await select.selectOption('');
  await expect(select).toHaveValue('');
  expect(categories).toEqual(['sports', null]);

  const input = page.getByRole('textbox');
  const add = page.getByRole('button', { name: 'Ajouter la note' });
  await expect(add).toBeDisabled();
  await input.fill('Relancer le BET');
  await add.click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(input).toHaveValue('Relancer le BET');
  await add.click();
  await expect(page.getByRole('status')).toHaveText('Note ajoutée');
  await expect(input).toHaveValue('');
  await page.reload();
  await expect(page.getByText('Relancer le BET', { exact: true })).toHaveCount(1);
});

test('croise les critères et recalcule le bilan des dossiers décidés', async ({ page }) => {
  await page.goto('/e2e/fixtures/tender-follow-up.html?analysis');
  await page.getByText('Bilan commercial du cabinet', { exact: false }).click();
  const total = page.locator('tfoot tr');
  await expect(total).toContainText('50 %');
  await page.getByText('Filtres complémentaires', { exact: false }).click();
  await page.getByRole('combobox', { name: 'Nature des travaux' }).selectOption('extension');
  await expect(total).toContainText('100 %');
  await page.getByRole('combobox', { name: 'Regrouper par' }).selectOption('quarter');
  await expect(page.locator('tbody')).toContainText('2025 · T2');
  await page.getByRole('combobox', { name: 'Mission', exact: true }).selectOption('amo');
  await expect(total.locator('td').nth(1)).toHaveText('0');
  await page.getByRole('button', { name: 'Effacer ces filtres' }).click();
  await expect(total).toContainText('50 %');
});

test('signale les lectures partielles du DCE et retrouve la pièce source', async ({ page }) => {
  await page.route('**/api/documents?**', route => route.fulfill({ json: [
    { id: 'rc', name: 'RC.pdf', category: 'DCE', mime_type: 'application/pdf', file_url: 'archioffice://documents/rc.pdf' },
  ] }));
  await page.goto('/e2e/fixtures/tender-follow-up.html?dce');
  await expect(page.getByText('Documents non analysés · Plan.pdf')).toBeVisible();
  await expect(page.getByText('Documents lus en partie · CCAP.pdf')).toBeVisible();
  const attachment = page.locator('#tender-document-rc');
  await expect(attachment).toBeVisible();
  await page.getByRole('button', { name: 'RC.pdf · p. 2' }).click();
  await expect(attachment).toBeFocused();
  await page.getByText('Présentation et nombre de pages', { exact: false }).click();
  await page.getByRole('button', { name: 'Annexe.docx', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Pièce introuvable');
});
