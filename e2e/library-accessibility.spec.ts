import { expect, test } from '@playwright/test';
import type { ArticleBibliotheque, Referentiels } from '../src/types/library';

const title = 'Ouvrage fictif – Réfection complète de la façade avec traitement des points singuliers';
const item: ArticleBibliotheque = {
  id: 'article-fictif', designation: title, unite: 'm²', prix_unitaire: 125,
  code: 'FICTIF-01', categorie: null, lot_type: null, description: 'Description synthétique.',
  notes: '', source: null, date_prix: null, usage_count: 2, last_used_at: null,
  favori: false, origine: 'saisie', created_by: null, created_at: null,
  sfb_code: null, dtu_code: 'DTU FICTIF', corps_etat_code: 'fictif', naf_code: null, associes: [],
};
const refs: Referentiels = {
  sfb: [], naf: [], corpsEtat: [{ code: 'fictif', famille: 'Famille fictive', libelle: 'Corps d’état fictif', position: 1 }],
  dtu: [{ code: 'DTU FICTIF', prefixe: 'NF DTU', numero: 'FICTIF', titre: 'Intitulé synthétique volontairement long pour vérifier les filtres et le redimensionnement', norme: null, amendement: false }],
  dtuParCorpsEtat: { fictif: ['DTU FICTIF'] }, corpsEtatParDtu: { 'DTU FICTIF': ['fictif'] },
};

for (const theme of ['light', 'dark'] as const) {
  test.describe('Bibliothèque – ' + theme, () => {
    test.use({ locale: 'fr-FR', colorScheme: theme, serviceWorkers: 'block', reducedMotion: 'reduce' });
    test('répartition des panneaux, sélection clavier et fiche sans rognage', async ({ context, page, baseURL, isMobile }) => {
      test.setTimeout(60_000);
      if (!baseURL || !['localhost', '127.0.0.1'].includes(new URL(baseURL).hostname))
        throw new Error('Recette locale synthétique uniquement.');
      const origin = new URL(baseURL).origin;
      const writes: string[] = [];
      await context.routeWebSocket('**/*', ws => ws.close());
      await context.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (url.origin !== origin) return route.abort();
        if (!['GET', 'HEAD'].includes(route.request().method())) {
          writes.push(route.request().method() + ' ' + url.pathname);
          return route.fulfill({ status: 403 });
        }
        if (url.pathname === '/api/referentiels') return route.fulfill({ json: refs });
        if (url.pathname === '/api/price-library/repartition') return route.fulfill({ json: { total: 1, clauses: 0, parCorpsEtat: { fictif: 1 }, parDtu: { 'DTU FICTIF': 1 }, parOrigine: { saisie: 1 } } });
        if (url.pathname === '/api/price-library') return route.fulfill({ json: url.searchParams.get('dossier') === 'clauses' ? [] : [item] });
        if (url.pathname === '/api/price-library/article-fictif/prix') return route.fulfill({ json: { observations: [], stats: { nombre: 0, min: null, mediane: null, max: null } } });
        if (url.pathname.startsWith('/api/')) return route.fulfill({ status: 501 });
        return route.continue();
      });
      await page.addInitScript(({ theme }) => {
        localStorage.setItem('i18nextLng', 'fr');
        localStorage.setItem('vite-ui-theme', theme);
      }, { theme });
      await page.setViewportSize(isMobile ? { width: 390, height: 844 } : { width: 1024, height: 768 });
      await page.goto('/e2e/fixtures/library-accessibility.html');
      const nav = page.getByRole('navigation', { name: 'Nomenclature des corps d’état' });
      const results = page.getByRole('region', { name: 'Résultats de la bibliothèque' });
      const articles = page.getByRole('region', { name: 'Articles de la bibliothèque' });
      const detail = page.getByRole('region', { name: 'Fiche de l’article' });
      await expect(nav.getByRole('button', { name: 'Famille fictive' })).toBeVisible();
      const family = nav.getByRole('button', { name: 'Famille fictive' });
      await family.press('Enter');
      await expect(family).toHaveAttribute('aria-expanded', 'false');
      await family.press('Space');
      await expect(family).toHaveAttribute('aria-expanded', 'true');
      const métier = nav.getByRole('button', { name: /Corps d’état fictif/ });
      await métier.press('Enter');
      await expect(métier).toHaveAttribute('aria-pressed', 'true');
      await expect(articles.getByRole('textbox', { name: 'Rechercher un ouvrage...' })).toBeVisible();
      await expect(articles.getByRole('combobox', { name: 'NF DTU applicable' })).toBeVisible();
      await results.focus();
      await expect(results).toBeFocused();
      const select = results.getByRole('button', { name: title, exact: true });
      const favorite = results.getByRole('button', { name: 'Favori : ' + title });
      await expect(select).toBeVisible({ timeout: 30_000 });
      await expect(favorite).toHaveAttribute('aria-pressed', 'false');
      await expect(favorite.locator('xpath=ancestor::button')).toHaveCount(0);
      if (isMobile) await select.tap(); else await select.press('Enter');
      const heading = detail.getByRole('heading', { name: title, exact: true });
      await expect(heading).toBeFocused();
      await expect(select).toHaveAttribute('aria-current', 'true');
      const field = detail.getByRole('textbox', { name: 'Désignation' });
      await expect(field).toHaveValue(title);
      const assertGeometry = async () => {
        const dimensions = await page.locator('.library-workspace').evaluate(root => {
          const rootRect = root.getBoundingClientRect();
          const children = [...root.querySelectorAll<HTMLElement>('.library-trades, .library-articles, .library-detail')];
          const title = root.querySelector<HTMLElement>('.library-detail h3')!;
          return { root: rootRect.width, overflow: document.documentElement.scrollWidth - innerWidth,
            panesFit: children.every(el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.left >= rootRect.left - 1 && r.right <= rootRect.right + 1; }),
            titleFits: title.scrollWidth <= title.clientWidth + 1,
            detailFits: children[2].scrollWidth <= children[2].clientWidth + 1 };
        });
        expect(dimensions.root).toBeGreaterThan(0);
        expect(dimensions.overflow).toBeLessThanOrEqual(1);
        expect(dimensions.panesFit).toBeTruthy();
        expect(dimensions.titleFits).toBeTruthy();
        expect(dimensions.detailFits).toBeTruthy();
        const save = detail.getByRole('button', { name: 'Enregistrer', exact: true });
        await expect(save).toBeVisible();
      };
      await assertGeometry();
      await test.info().attach('bibliotheque-' + theme, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
      if (!isMobile) {
        await field.fill('Désignation fictive non enregistrée');
        await page.setViewportSize({ width: 1600, height: 900 });
        await assertGeometry();
        await expect(field).toHaveValue('Désignation fictive non enregistrée');
        await page.setViewportSize({ width: 768, height: 1024 });
        await assertGeometry();
        await expect(field).toHaveValue('Désignation fictive non enregistrée');
      }
      expect(writes).toEqual([]);
    });
  });
}
