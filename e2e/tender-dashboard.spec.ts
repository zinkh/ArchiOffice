import { test, expect, type Page } from '@playwright/test';

test.use({ locale: 'fr-FR', timezoneId: 'Europe/Paris' });

const base = { client: '', status: 'Draft', value: 0, notes: '', type: 'MAPA', specialties_list: [] };
const tenders = [
  { ...base, id: 'ecole', title: "Rénovation d'un groupe scolaire", client: 'Commune de Laxou', submission_deadline: '2026-12-28T12:00' },
  { ...base, id: 'mairie', title: "Extension d'une mairie", client: 'Commune de Pompey', submission_deadline: '2027-01-18T17:00' },
  { ...base, id: 'thermes', title: 'Mise en sécurité des anciens thermes', submission_deadline: '2026-09-28' },
  { ...base, id: 'logements', title: 'Construction de 36 logements locatifs', client: 'Logement social', submission_deadline: '' },
];

async function prepare(page: Page) {
  await page.clock.setFixedTime(new Date('2026-12-23T12:00:00+01:00'));
  await page.route(url => url.pathname.startsWith('/api/'), route => {
    const { pathname } = new URL(route.request().url());
    if (pathname === '/api/tenders') return route.fulfill({ json: tenders });
    if (pathname === '/api/milestones') return route.fulfill({ json: [
      { id: 'visite', tender_id: 'mairie', title: 'Visite du site', due_date: '2027-01-06T14:30', completed: false },
    ] });
    if (pathname === '/api/tender-partner-solicitations') return route.fulfill({ json: [
      { id: '1', tender_id: 'ecole', status: 'sollicite' }, { id: '2', tender_id: 'mairie', status: 'accepte' },
    ] });
    return route.fulfill({ json: [] });
  });
}

const block = (page: Page, name: string) => page.locator('section').filter({ has: page.getByRole('heading', { name }) });

test('rappelle échéances, consultations échues et candidatures sans sollicitation', async ({ page }) => {
  await prepare(page);
  await page.goto('/e2e/fixtures/tender-dashboard.html');
  const upcoming = block(page, 'Échéances à venir');
  await expect(upcoming.getByText('J-5', { exact: true })).toBeVisible();
  await expect(upcoming.getByText('Visite du site')).toBeVisible();
  await expect(upcoming.getByText("1 dossier n'a pas de date limite")).toBeVisible();
  await expect(block(page, 'Consultations échues').getByText('dépassée de 86 jours')).toBeVisible();
  await expect(block(page, 'Candidatures sans sollicitation').getByRole('link', { name: "Solliciter un bureau d'études" }))
    .toHaveAttribute('href', '/tenders/logements?tab=partenaires');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  if (process.env.HELP_SCREENSHOTS) {
    await page.screenshot({ path: `${process.env.HELP_SCREENSHOTS}/tableau-de-bord-${test.info().project.name}.png`, fullPage: true });
  }
  await upcoming.getByRole('button', { name: 'Renseigner les dates' }).click();
  await upcoming.getByRole('button', { name: 'Compléter' }).click();
  await expect(page.getByRole('heading', { name: "Modifier l'offre" })).toBeVisible();
});

test('marque une offre déposée, puis annule', async ({ page }) => {
  await prepare(page);
  const bodies: object[] = [];
  await page.route('**/api/tenders/thermes/tracking', route => {
    bodies.push(route.request().postDataJSON());
    return route.fulfill({ json: { success: true } });
  });
  await page.goto('/e2e/fixtures/tender-dashboard.html');
  const expired = block(page, 'Consultations échues');
  await expired.getByRole('button', { name: 'Marquer déposée' }).click();
  await expect(expired.getByText('Aucune consultation échue.')).toBeVisible();
  await page.getByRole('button', { name: 'Annuler' }).click();
  await expect(expired.getByText('dépassée de 86 jours')).toBeVisible();
  expect(bodies).toEqual([{ status: 'Submitted' }, { status: 'Draft' }]);
});

test("annonce une lecture en échec au lieu d'afficher des compteurs vides", async ({ page }) => {
  await prepare(page);
  let failing = true;
  await page.route('**/api/tender-partner-solicitations*', route =>
    failing ? route.fulfill({ status: 500, json: { error: 'Indisponible' } }) : route.fulfill({ json: [] }));
  await page.goto('/e2e/fixtures/tender-dashboard.html');
  await expect(page.getByRole('alert')).toContainText("n'a pas pu être chargé");
  await expect(page.getByRole('heading', { name: 'Consultations échues' })).toHaveCount(0);
  failing = false;
  await page.getByRole('button', { name: 'Réessayer' }).click();
  await expect(page.getByRole('heading', { name: 'Consultations échues' })).toBeVisible();
});
