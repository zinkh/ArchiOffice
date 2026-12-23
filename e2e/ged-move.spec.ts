// GED : déplacement d'une sélection vers une affaire et une phase, et ouverture des affaires au survol pendant un glisser.
import { expect, test, type Page } from '@playwright/test';

const projects = [
  { id: 'a', project_code: '2529', name: 'Affaire Alpha' }, { id: 'b', project_code: '2607', name: 'Affaire Beta' },
  { id: 'c', project_code: '2419', name: 'Affaire Gamma' }, { id: 'z', project_code: '1901', name: 'Affaire close', archived_at: '2026-01-01' },
];
const doc = (id: string, name: string, over = {}) => ({
  id, name, project_id: null, phase: null, category: 'Autre', resource_type: 'projects', resource_id: null, version: 1,
  file_url: 'x', uploaded_by: 'Test', uploaded_at: '2026-12-23T08:00:00Z', ...over,
});

test.use({ locale: 'fr-FR', serviceWorkers: 'block', reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } });
test.skip(({ isMobile }) => !!isMobile, 'Le glisser depuis le bureau n’existe pas sur téléphone.');

async function ouvrir(page: Page, baseURL: string, puts: Record<string, any>) {
  const origin = new URL(baseURL).origin;
  let docs = [doc('d1', 'devis chauffage.pdf'), doc('d2', 'fiche technique.pdf'), doc('d3', 'cerfa.pdf', { resource_type: 'permits', resource_id: 'p1' }), doc('d4', 'plan RDC.pdf', { project_id: 'b', phase: 'PRO' })];
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/api/documents') return route.fulfill({ json: docs });
    if (url.pathname === '/api/projects') return route.fulfill({ json: projects });
    if (url.pathname.startsWith('/api/documents/') && route.request().method() === 'PUT') {
      const id = url.pathname.split('/').pop()!;
      if (id === 'd2' && !puts.d2) { puts.d2 = 'refus'; return route.fulfill({ status: 500, json: { error: 'Espace de stockage injoignable.' } }); }
      const body = route.request().postDataJSON();
      puts[id] = body;
      docs = docs.map(d => (d.id === id ? { ...d, ...body } : d));
      return route.fulfill({ json: { success: true } });
    }
    if (url.pathname.startsWith('/api/')) return route.fulfill({ json: [] });
    return route.continue();
  });
  await page.addInitScript(() => localStorage.setItem('i18nextLng', 'fr'));
  await page.goto('/e2e/fixtures/ged.html');
  await expect(page.getByRole('row', { name: /devis chauffage/ })).toBeVisible({ timeout: 30_000 });
}

test('déplace la sélection, garde les échecs cochés et permet de réessayer', async ({ page, baseURL }) => {
  const puts: Record<string, any> = {};
  await ouvrir(page, baseURL!, puts);
  for (const nom of ['devis chauffage.pdf', 'fiche technique.pdf', 'cerfa.pdf']) await page.getByRole('checkbox', { name: `Sélectionner ${nom}` }).check();
  await page.getByRole('button', { name: 'Déplacer', exact: true }).click();
  const dialog = page.getByRole('dialog');
  const valider = dialog.getByRole('button', { name: 'Déplacer', exact: true });
  await expect(valider).toBeDisabled();
  await expect(dialog.getByLabel('Affaire').getByRole('option', { name: /close/ })).toHaveCount(0);
  await dialog.getByLabel('Affaire').selectOption('a');
  await dialog.getByLabel('Phase').selectOption('ACT');
  await expect(dialog.getByText(/1 document est rattaché à une fiche/)).toBeVisible();

  await valider.click();
  await expect(dialog.getByRole('alert')).toContainText('fiche technique.pdf : ');
  expect(puts.d1).toMatchObject({ project_id: 'a', phase: 'ACT', name: 'devis chauffage.pdf' });
  await expect(page.getByRole('checkbox', { name: 'Sélectionner fiche technique.pdf' })).toBeChecked();
  await expect(page.getByRole('checkbox', { name: 'Sélectionner devis chauffage.pdf' })).not.toBeChecked();

  await valider.click();
  await expect(dialog).toHaveCount(0);
  expect(puts.d2).toMatchObject({ project_id: 'a', phase: 'ACT' });
});

test('pendant un glisser de fichiers, seule l’affaire survolée s’ouvre, et tout se referme à la fin', async ({ page, baseURL }) => {
  await ouvrir(page, baseURL!, {});
  const nav = page.getByRole('navigation', { name: 'Navigation des documents' });
  const zone = (nom: string) => nav.getByRole('button', { name: new RegExp(`^${nom}`) });
  const files = await page.evaluateHandle(() => { const dt = new DataTransfer(); dt.items.add(new File(['x'], 'a.pdf')); return dt; });
  await zone('Affaire Beta').dispatchEvent('dragenter', { dataTransfer: files });
  await expect(zone('Affaire Alpha')).toBeVisible();
  const ouvertes = nav.getByRole('button', { name: /^Replier/ });
  await expect(ouvertes).toHaveCount(0);

  // Traverser une affaire sans s'y arrêter ne l'ouvre pas.
  await zone('Affaire Gamma').dispatchEvent('dragover', { dataTransfer: files });
  await zone('Affaire Alpha').dispatchEvent('dragover', { dataTransfer: files });
  await expect(nav.getByRole('button', { name: 'Replier Affaire Alpha' })).toBeVisible();
  await expect(ouvertes).toHaveCount(1);
  await expect(nav.getByRole('button', { name: /^ACT/ })).toHaveCount(1);

  await page.evaluate(() => window.dispatchEvent(new Event('dragend')));
  await expect(ouvertes).toHaveCount(0);
});
