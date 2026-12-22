import { expect, test } from '@playwright/test';
import type { ArticleBibliotheque } from '../src/types/library';

const article = (id: string, designation: string): ArticleBibliotheque => ({
  id, designation, unite: 'U', prix_unitaire: 10, code: '', categorie: null, lot_type: null, description: '',
  notes: '', source: null, date_prix: null, usage_count: 0, last_used_at: null, favori: false,
  origine: 'saisie', created_by: null, created_at: null, sfb_code: null, dtu_code: null, corps_etat_code: null, naf_code: null,
});
const principal = { ...article('principal-fictif', 'Fenêtre fictive'), associes: [{ articleId: 'associe-fictif' }] };
const associe = article('associe-fictif', 'Volet fictif');
const clause = { ...article('clause-fictive', 'Clause fictive'), categorie: 'clauses_generales' };

for (const theme of ['light', 'dark'] as const) {
  test.describe('Insertion bibliothèque — ' + theme, () => {
    test.use({ locale: 'fr-FR', colorScheme: theme, serviceWorkers: 'block', reducedMotion: 'reduce' });
    test('postes associés, sélection tactile/clavier, choix d’insertion et annulation', async ({ context, page, baseURL, isMobile }) => {
      test.setTimeout(60_000);
      if (!baseURL || !['localhost', '127.0.0.1'].includes(new URL(baseURL).hostname))
        throw new Error('Recette locale synthétique uniquement.');
      const origin = new URL(baseURL).origin;
      const used: string[] = [];
      const unexpected: string[] = [];
      await context.routeWebSocket('**/*', ws => ws.close());
      await context.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (url.origin !== origin) return route.abort();
        const method = route.request().method();
        if (!['GET', 'HEAD'].includes(method)) {
          if (method === 'POST' && /^\/api\/price-library\/(principal-fictif|associe-fictif)\/used$/.test(url.pathname)) {
            used.push(url.pathname);
            return route.fulfill({ json: { success: true } });
          }
          unexpected.push(method + ' ' + url.pathname);
          return route.fulfill({ status: 403 });
        }
        if (url.pathname === '/api/referentiels') return route.fulfill({ json: { sfb: [], naf: [], corpsEtat: [], dtu: [], dtuParCorpsEtat: {}, corpsEtatParDtu: {} } });
        if (url.pathname === '/api/price-library') {
          if (url.searchParams.has('ids')) return route.fulfill({ json: [associe] });
          if (url.searchParams.get('dossier') === 'clauses') return route.fulfill({ json: [clause] });
          return route.fulfill({ json: [principal, associe] });
        }
        if (url.pathname.startsWith('/api/')) return route.fulfill({ status: 501 });
        return route.continue();
      });
      await page.addInitScript(({ theme }) => {
        localStorage.setItem('i18nextLng', 'fr');
        localStorage.setItem('vite-ui-theme', theme);
      }, { theme });
      await page.setViewportSize(isMobile ? { width: 390, height: 844 } : { width: 1024, height: 768 });
      await page.goto('/e2e/fixtures/library-insertion.html');
      const editor = page.getByRole('region', { name: 'Postes associés' });
      const search = editor.getByRole('textbox', { name: 'Rechercher un article à associer…' });
      await search.fill('fictif');
      const candidates = editor.getByRole('list', { name: 'Articles à associer' });
      await expect(candidates.getByRole('button', { name: 'Fenêtre fictive' })).toHaveCount(0);
      const candidate = candidates.getByRole('button', { name: 'Volet fictif' });
      if (isMobile) await candidate.tap(); else await candidate.press('Enter');
      await expect(search).toBeFocused();
      const selected = editor.getByRole('list', { name: 'Postes associés sélectionnés' });
      const remove = selected.getByRole('button', { name: 'Retirer Volet fictif' });
      await expect(remove).toBeVisible();
      await remove.press('Enter');
      await expect(search).toBeFocused();
      await expect(remove).toHaveCount(0);

      const opener = page.getByRole('button', { name: 'Ouvrir la bibliothèque fictive' });
      await opener.focus();
      await opener.press('Enter');
      const panel = page.getByRole(isMobile ? 'dialog' : 'region', { name: "Bibliothèque d'ouvrages" });
      await expect(panel).toBeVisible();
      if (isMobile) await expect(panel).toBeFocused();
      const tabs = panel.getByRole('tablist', { name: 'Dossier de la bibliothèque' });
      const works = tabs.getByRole('tab', { name: 'Ouvrages', exact: true });
      const clauses = tabs.getByRole('tab', { name: 'Clauses générales' });
      await works.press('End');
      await expect(clauses).toBeFocused();
      await expect(clauses).toHaveAttribute('aria-selected', 'true');
      await expect(panel.getByRole('tabpanel', { name: 'Clauses générales' }).getByRole('checkbox', { name: 'Clause fictive' })).toBeVisible();
      await clauses.press('Home');
      await expect(works).toBeFocused();
      await expect(works).toHaveAttribute('aria-selected', 'true');
      const results = panel.getByRole('region', { name: 'Résultats de la bibliothèque' });
      const check = results.getByRole('checkbox', { name: 'Fenêtre fictive' });
      const favorite = results.getByRole('button', { name: 'Favori : Fenêtre fictive' });
      await expect(favorite).toHaveAttribute('aria-pressed', 'false');
      await check.press('Space');
      await expect(check).toBeChecked();
      const insert = panel.getByRole('button', { name: 'Insérer (1)', exact: true });
      await expect(insert).toBeDisabled();
      await panel.getByRole('checkbox', { name: 'Destination fictive' }).check();
      await expect(insert).toBeEnabled();
      if (isMobile) {
        await insert.focus();
        await page.keyboard.press('Tab');
        await expect(panel.getByRole('button', { name: 'Fermer' })).toBeFocused();
      }

      await insert.press('Enter');
      const confirmation = page.getByRole('alertdialog', { name: 'Insérer aussi 1 poste associé ?' });
      await expect(confirmation).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(confirmation).toHaveCount(0);
      await expect(check).toBeChecked();
      expect(used).toEqual([]);

      await insert.press('Enter');
      await confirmation.getByRole('button', { name: 'Insérer avec les associés' }).click();
      await expect(confirmation).toHaveCount(0);
      await expect.poll(() => [...used].sort()).toEqual(['/api/price-library/associe-fictif/used', '/api/price-library/principal-fictif/used']);
      await expect(check).not.toBeChecked();
      await check.press('Space');
      await insert.press('Enter');
      await confirmation.getByRole('button', { name: 'Insérer seulement la sélection' }).click();
      await expect(confirmation).toHaveCount(0);
      await expect.poll(() => used.length).toBe(3);
      await expect(check).not.toBeChecked();
      if (isMobile) await page.keyboard.press('Escape'); else await panel.getByRole('button', { name: 'Fermer' }).click();
      await expect(panel).toHaveCount(0);
      if (isMobile) await expect(opener).toBeFocused();
      await expect(page.getByLabel('Insertions fictives')).toHaveText('[["principal-fictif","associe-fictif"],["principal-fictif"]]');
      expect(unexpected).toEqual([]);
    });
  });
}
