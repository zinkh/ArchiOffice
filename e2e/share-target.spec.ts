import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';

// Le chat vient du module d'agents (dépôt privé) : rien à vérifier quand il n'est pas installé.
test.skip(!fs.existsSync('packages/archioffice-agents/src/client/index.ts'), "Module d'agents absent");
test.use({ locale: 'fr-FR' });

const URL_PARTAGE = '/e2e/fixtures/share-target.html?shareId=s1';

/** Dépose un partage dans la vraie base du navigateur, comme le service worker, et sert une API réduite. */
async function prepare(page: Page) {
  const conversation = { id: 'ancienne', messages: [{ id: 'm1', role: 'assistant', content: 'Fiche contact créée.', created_at: '2026-01-05T09:00:00Z' }] as object[] };
  const inspirations: string[] = [];
  await page.route(url => url.pathname.startsWith('/api/'), route => {
    const { pathname } = new URL(route.request().url());
    if (pathname === '/api/agents') return route.fulfill({ json: [{ id: 'sophie', name: 'Sophie', role_title: 'Secrétaire administrative', is_active: true }] });
    if (pathname === '/api/agents/token-balance') return route.fulfill({ json: { balance_eur_cents: 4500 } });
    if (pathname.endsWith('/conversation/new')) { conversation.id = 'neuve'; conversation.messages = []; return route.fulfill({ json: { ok: true } }); }
    if (pathname.endsWith('/conversation')) return route.fulfill({ json: { conversation: { id: conversation.id, agent_id: 'sophie' }, messages: conversation.messages } });
    if (pathname === '/api/documents') return route.fulfill({ status: 201, json: { id: 'd1' } });
    if (pathname === '/api/inspiration-items') { inspirations.push(route.request().postData() ?? ''); return route.fulfill({ status: 201, json: { item: { id: 's1-0' } } }); }
    return route.fulfill({ json: [] });
  });
  await page.goto('/e2e/fixtures/share-target.html');
  await expect(page.getByRole('heading', { name: 'Ajouter à ArchiOffice' })).toBeVisible();
  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const request = indexedDB.open('archioffice-share-target', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('shares', { keyPath: 'id' });
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const tx = request.result.transaction('shares', 'readwrite');
      tx.objectStore('shares').put({ id: 's1', createdAt: Date.now(), title: 'Pavillon en bois', text: 'https://exemple.fr/pavillon', url: '', files: [] });
      tx.oncomplete = () => { request.result.close(); resolve(); };
    };
  }));
  await page.goto(URL_PARTAGE);
  await expect(page.getByRole('button', { name: 'Ajouter aux inspirations' })).toBeVisible();
  return { inspirations };
}

test('ouvre une nouvelle discussion, et le bouton Retour n’annonce pas un partage perdu', async ({ page }) => {
  await prepare(page);
  if (process.env.HELP_SCREENSHOTS) await page.screenshot({ path: `${process.env.HELP_SCREENSHOTS}/partage-${test.info().project.name}.png` });
  await page.getByRole('button', { name: /Nouvelle discussion avec l/ }).click();
  await expect(page.getByRole('textbox', { name: 'Message à l’agent' })).toHaveValue(/https:\/\/exemple\.fr\/pavillon/);
  await expect(page.getByText('Fiche contact créée.')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Documents' })).toBeAttached();

  // Android peut rouvrir l'adresse du partage : elle mène à l'écran où il a été rangé.
  await page.goto(URL_PARTAGE);
  await expect(page.getByRole('heading', { name: 'Documents' })).toBeVisible();
  await expect(page.getByText(/introuvable|plus disponible/)).toHaveCount(0);
});

test('ajoute un lien partagé aux inspirations', async ({ page }) => {
  const { inspirations } = await prepare(page);
  await page.getByRole('textbox', { name: /Tags de l/ }).fill('Bois, pavillon');
  await page.getByRole('button', { name: 'Ajouter aux inspirations' }).click();
  await expect(page.getByRole('heading', { name: 'Ajouté aux inspirations' })).toBeVisible();
  expect(inspirations).toHaveLength(1);
  expect(inspirations[0]).toContain('["Bois","pavillon"]');
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Inspirations' })).toBeVisible();
});
