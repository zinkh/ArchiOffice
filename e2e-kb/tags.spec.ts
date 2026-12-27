// Tags d'une page : ajout, retrait, enregistrement, recherche en touchant un tag. Voir playwright.kb.config.ts.
import { expect, test } from '@playwright/test';

const PAGE = '/e2e-kb/fixtures/base-de-donnees.html';
const API = `http://127.0.0.1:${process.env.KB_API_PORT ?? 4311}`;

test('pose des tags sur une page et la retrouve par son tag', async ({ page, request }) => {
  await request.post(`${API}/__reset`);
  // La fausse base n'a pas de valeurs par défaut : la page naît avec un tag, comme la colonne réelle avec un tableau.
  const created = await (await request.post(`${API}/api/kb/pages`, { data: { title: 'Pavillon en bois', icon: '💡', texte: 'Assemblage sans métal.', tags: ['Inspiration'] } })).json();
  await request.post(`${API}/api/kb/pages`, { data: { title: 'Escalier en acier', tags: ['Métal', 'Inspiration'] } });

  await page.goto(PAGE);
  await page.getByRole('button', { name: /Pavillon en bois/ }).click();
  const tags = page.getByRole('region', { name: 'Tags' }).last();
  await expect(tags.getByText('Inspiration', { exact: true })).toBeVisible();
  const field = tags.getByRole('combobox', { name: 'Ajouter un tag' });
  await field.fill('Bois, Robotique');
  await field.press('Enter');
  await field.fill('bois');
  await field.press('Enter');
  await expect(tags.getByRole('button', { name: /^Retirer le tag/ })).toHaveCount(3);
  const stored = async () => (await (await request.get(`${API}/api/kb/pages/${created.id}`)).json()).tags;
  await expect.poll(stored).toEqual(['Inspiration', 'Bois', 'Robotique']);
  if (process.env.HELP_SCREENSHOTS) await page.screenshot({ path: `${process.env.HELP_SCREENSHOTS}/tags-${test.info().project.name}.png` });

  await tags.getByRole('button', { name: 'Retirer le tag Robotique' }).click();
  await expect.poll(stored).toEqual(['Inspiration', 'Bois']);

  await tags.getByRole('button', { name: 'Voir les pages avec le tag Bois' }).click();
  const results = page.getByRole('list', { name: 'Rechercher une page' });
  await expect(results.getByRole('button')).toHaveCount(1);
  await expect(results.getByRole('button', { name: /Pavillon en bois/ })).toBeVisible();
});
