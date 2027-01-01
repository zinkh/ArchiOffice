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
  // evaluateAll n'attend pas l'affichage : la liste doit être rendue avant la lecture des boutons.
  await expect(row.getByRole('button', { name: 'Supprimer le brouillon' })).toBeVisible();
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

/** Accepte la proposition « Réhabilitation de bureaux » en précisant le type de maître d'ouvrage. */
async function accepter(page: Page, type: string) {
  const envois: Record<string, unknown>[] = [];
  const documents: string[] = [];
  await open(page);
  await page.route('**/api/proposals/p2', route => {
    const corps = route.request().postDataJSON();
    envois.push(corps);
    const publique = corps.type_moa === 'public';
    return route.fulfill({ json: { ...corps, acceptance: { project_id: 'a1', type_moa: corps.type_moa, contrat_id: publique ? null : 'k1' } } });
  });
  await page.route('**/api/documents', route => {
    documents.push(route.request().postDataBuffer()!.toString('latin1'));
    return route.fulfill({ status: 201, json: { id: 'd1' } });
  });
  const row = page.getByRole('row').filter({ hasText: 'Réhabilitation de bureaux' });
  await row.getByRole('button', { name: 'Accepter et créer l’affaire' }).click();
  const dialog = page.getByRole('dialog', { name: 'Accepter la proposition' });
  await dialog.getByLabel(type).check();
  await dialog.getByRole('button', { name: 'Accepter' }).click();
  return { envois, documents };
}

test('demande le type de maître d’ouvrage puis annonce le contrat créé', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Tableau du bureau');
  const { envois } = await accepter(page, 'Privé');
  await expect(page.getByRole('button', { name: 'Ouvrir le contrat' })).toBeVisible();
  expect(envois).toEqual([expect.objectContaining({ status: 'Accepted', type_moa: 'prive' })]);
});

test('marché public : importe les pièces signées, sans contrat automatique', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Tableau du bureau');
  const { documents } = await accepter(page, 'Public');
  const dialog = page.getByRole('dialog', { name: 'Affaire créée, marché public' });
  await expect(dialog.getByRole('button', { name: 'Créer le contrat' })).toBeVisible();
  await dialog.locator('input[type=file]').setInputFiles([
    { name: 'AE signé.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-') },
    { name: 'CCAP.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-') },
  ]);
  await expect(dialog.getByLabel('Type de pièce : AE signé.pdf')).toHaveValue('acte_engagement');
  await dialog.getByRole('button', { name: 'Importer 2 pièces' }).click();
  await expect(dialog.getByText('Importée')).toHaveCount(2);
  await expect(dialog.getByRole('button', { name: 'Terminer' })).toBeVisible();
  expect(documents).toHaveLength(2);
  expect(documents[0]).toContain('a1');
});

for (const theme of ['light','dark']) {
  test('résumé compact des propositions — '+theme, async ({page,isMobile}, info) => {
    test.skip(isMobile, 'Matrice unique');
    await page.route('**/*', route => new URL(route.request().url()).origin === new URL(info.project.use.baseURL!).origin ? route.fallback() : route.abort());
    await page.setViewportSize({width:360,height:800});
    await open(page,theme==='dark'?'?dark':'');
    const title=page.getByText("Extension d'une maison",{exact:true}).filter({visible:true});
    await expect(title).toBeVisible();
    await expect(page.getByText(/4[\\s\\u00a0\\u202f]*800.*HT/).filter({visible:true})).toBeVisible();
    await expect(page.getByText('Brouillon',{exact:true}).filter({visible:true})).toBeVisible();
    await expect(page.getByRole('button',{name:'Archiver la proposition'})).toHaveCount(0);
    await info.attach('propositions-'+theme+'-360-replie',{body:await page.screenshot({fullPage:true}),contentType:'image/png'});
    await title.click();
    const archive=page.getByRole('button',{name:'Archiver la proposition'}).first();
    await expect(archive).toBeVisible();
    const rect=await archive.boundingBox();
    expect(rect!.width).toBeGreaterThanOrEqual(44);expect(rect!.height).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBe(0);
    await info.attach('propositions-'+theme+'-360-ouvert',{body:await page.screenshot({fullPage:true}),contentType:'image/png'});
  });
}
