import { expect, test } from '@playwright/test';

const fixture = '/e2e/fixtures/phase1-accessibility.html';

test.beforeEach(async ({ page }) => {
  // Aucun accès à un service externe ni à des comptes réels.
  await page.route(/https?:\/\/placeholder\.supabase\.co\//, route => route.abort());
});

test('navigation équipe : contrôle actif, clavier et visibilité selon le rôle', async ({ page }) => {
  await page.goto(fixture);
  const nav = page.getByRole('navigation');
  const buttons = nav.getByRole('button');
  await expect(buttons).toHaveCount(3);
  await expect(buttons.nth(0)).toHaveAttribute('aria-current', 'page');
  await buttons.nth(1).focus();
  await page.keyboard.press('Enter');
  await expect(buttons.nth(1)).toHaveAttribute('aria-current', 'page');
  await expect(nav.locator('[aria-current="page"]')).toHaveCount(1);
  expect((await buttons.nth(1).boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await page.goto(fixture + '?admin');
  await expect(page.getByRole('navigation').getByRole('button')).toHaveCount(4);
});

for (const theme of ['light', 'dark']) {
  test(`nouvelle conversation : sélection, confinement et restitution du focus (${theme})`, async ({ page }) => {
    await page.addInitScript(value => localStorage.setItem('vite-ui-theme', value), theme);
    await page.goto(fixture);
    const trigger = page.getByRole('button', { name: 'Ouvrir une conversation fictive' });
    // Le focus clavier explicite reproduit également l'ouverture sur mobile.
    await trigger.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Nouvelle conversation' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('textbox', { name: 'Rechercher une personne' })).toBeFocused();
    const alice = dialog.getByRole('button', { name: 'Alice Fictive' });
    const bob = dialog.getByRole('button', { name: 'Bob Fictif' });
    await alice.click();
    await expect(alice).toHaveAttribute('aria-pressed', 'true');
    await bob.click();
    await expect(bob).toHaveAttribute('aria-pressed', 'true');
    await dialog.getByRole('textbox', { name: 'Nom du groupe' }).fill('Groupe fictif');
    const create = dialog.getByRole('button', { name: 'Créer le groupe' });
    await create.focus();
    await page.keyboard.press('Tab');
    await expect(dialog.getByRole('button', { name: 'Fermer' })).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(create).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();
  });
}
