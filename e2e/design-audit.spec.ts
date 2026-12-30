import { test, expect, type BrowserContext } from '@playwright/test';

// Audit only. No live tenant, no remote server, no credential, no persistent API.
const sizes = [
  { id: 'desktop', width: 1440, height: 900, touch: false },
  { id: 'tablet', width: 1024, height: 768, touch: true },
  { id: 'mobile', width: 390, height: 844, touch: true },
];
const tasks = [
  { id: 'installation', lotId: '', libelle: 'Installation du chantier', debut: '2026-12-23', fin: '2026-12-29', avancement: 100, source: 'manuel' },
  { id: 'fondations', lotId: 'go', libelle: 'Fondations et dallage', debut: '2026-12-30', fin: '2027-01-08', avancement: 40, source: 'manuel' },
  { id: 'charpente', lotId: 'bois', libelle: 'Pose de la charpente', debut: '2027-01-07', fin: '2027-01-15', avancement: 0, source: 'manuel', dependencies: ['fondations'] },
];
const businessCases = ['pro-dpgf','pro-cctp','pro-estimation','pro-draft','pro-save-error','pro-load-error','aor-nav','honoraires','facture-annulee','ged-format','ged-error'];
const scenarios = [
  ...businessCases.map(id=>({id,path:'/e2e/fixtures/design-business.html?case='+id,ready:'Recette métier isolée'})),
  { id: 'login', path: '/login', ready: '' },
  { id: 'catalogue', path: '/e2e/fixtures/design-components.html', ready: 'Catalogue de recette' },
  { id: 'catalogue-erreur', path: '/e2e/fixtures/design-components.html', ready: 'Catalogue de recette' },
  { id: 'catalogue-lecture', path: '/e2e/fixtures/design-components.html', ready: 'Catalogue de recette' },
  { id: 'catalogue-modal', path: '/e2e/fixtures/design-components.html', ready: 'Catalogue de recette' },
  { id: 'catalogue-confirmation', path: '/e2e/fixtures/design-components.html', ready: 'Catalogue de recette' },
  { id: 'act-bilan-ouvert', path: '/e2e/fixtures/tender-follow-up.html?analysis', ready: 'Bilan commercial du cabinet' },
  { id: 'det-planning-reglages', path: '/e2e/fixtures/chantier-planning.html', ready: '2026-S53' },
  { id: 'act-suivi', path: '/e2e/fixtures/tender-follow-up.html', ready: 'Ajouter la note' },
  { id: 'act-bilan', path: '/e2e/fixtures/tender-follow-up.html?analysis', ready: 'Bilan commercial du cabinet' },
  { id: 'det-planning', path: '/e2e/fixtures/chantier-planning.html', ready: '2026-S53' },
  { id: 'reunion-enregistrement', path: '/e2e/fixtures/meeting-recording.html?kind=meeting', ready: 'Démarrer l’enregistrement' },
  { id: 'det-enregistrement', path: '/e2e/fixtures/meeting-recording.html?kind=siteReport', ready: 'Démarrer l’enregistrement' },
];

async function isolate(context: BrowserContext, origin: string) {
  await context.route('**/*', async route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/api/projects/fixture/planning-chantier' && req.method() === 'GET') {
      return route.fulfill({ json: { available: true, planning: { version: 1, taches: tasks, hypotheses: [], genereLe: null }, entreprises: {} } });
    }
    if (url.pathname === '/api/invoices/audit-invoice/history' && req.method() === 'GET') return route.fulfill({ json: { chain: [], events: [] } });
    if (url.pathname === '/api/tender-activity-notes' && req.method() === 'GET') return route.fulfill({ json: [] });
    if (url.pathname.startsWith('/api/') || !['GET', 'HEAD'].includes(req.method())) {
      return route.fulfill({ status: 403, json: { error: 'API non autorisée dans la recette isolée' } });
    }
    return route.continue();
  });
}

for (const scenario of scenarios) for (const size of sizes) for (const theme of ['light', 'dark'] as const) {
  test(`audit ${scenario.id} ${size.id} ${theme}`, async ({ browser, baseURL }, info) => {
    test.skip(info.project.name !== 'desktop-chromium', 'Matrice dédiée, pas de doublon avec les projets existants');
    test.setTimeout(60_000);
    if (!baseURL) throw new Error('URL locale requise');
    const base = new URL(baseURL);
    if (base.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(base.hostname)) throw new Error('Audit interdit hors boucle locale');
    const context = await browser.newContext({
      baseURL, viewport: { width: size.width, height: size.height }, hasTouch: size.touch,
      isMobile: size.id === 'mobile', deviceScaleFactor: 1, locale: 'fr-FR', timezoneId: 'Europe/Paris',
      colorScheme: theme, reducedMotion: 'reduce', serviceWorkers: 'block',
    });
    try {
      await isolate(context, base.origin);
      await context.addInitScript(({ theme }) => {
        localStorage.setItem('vite-ui-theme', theme);
        const applyTheme = () => document.documentElement?.classList.add(theme);
        applyTheme();
        document.addEventListener('DOMContentLoaded', applyTheme, { once: true });
      }, { theme });
      const page = await context.newPage();
      const errors: string[] = [];
      page.on('pageerror', e => errors.push(e.message));
      await page.goto(scenario.path, { waitUntil: 'domcontentloaded' });
      if (scenario.id === 'login') {
        await expect(page.locator('input[type=email]').first()).toBeVisible({ timeout: 30_000 });
      } else {
        await expect(page.getByText(scenario.ready, { exact: false }).first()).toBeVisible({ timeout: 30_000 });
      }
      if (scenario.id === 'act-bilan-ouvert') {
        await page.getByText('Bilan commercial du cabinet', { exact: false }).click();
        await page.getByText('Filtres complémentaires', { exact: false }).click();
        await expect(page.locator('tfoot')).toBeVisible();
      }
      if (scenario.id === 'det-planning-reglages') {
        const settings = page.getByText('Affichage et exports', { exact: true });
        if (!(await page.getByLabel('Calendrier relatif').isVisible())) await settings.click();
        await expect(page.getByLabel('Calendrier relatif')).toBeVisible();
      }
      if (scenario.id === 'catalogue-erreur' || scenario.id === 'catalogue-lecture') {
        await page.getByLabel('État du formulaire').selectOption(scenario.id === 'catalogue-erreur' ? 'error' : 'readonly');
      }
      if (scenario.id === 'catalogue-modal') {
        await page.getByRole('button', { name: 'Ouvrir la fiche' }).click();
        await expect(page.getByRole('dialog')).toBeVisible();
        await page.getByLabel('Observation').fill('Observation de recette fictive');
      }
      if (scenario.id === 'catalogue-confirmation') {
        await page.getByRole('button', { name: 'Supprimer', exact: true }).click();
        await expect(page.getByRole('alertdialog')).toBeVisible();
      }
      if (scenario.id.startsWith('pro-') && ['pro-dpgf','pro-cctp','pro-estimation'].includes(scenario.id)) {
        await expect(page.getByText('Béton de fondation', { exact: false }).first()).toBeVisible();
      }
      if (['pro-draft','pro-save-error','pro-load-error'].includes(scenario.id)) await expect(page.getByRole('alert')).toBeVisible();
      if (scenario.id === 'aor-nav') await expect(page.getByRole('button',{name:/Réserves/})).toBeVisible();
      if (scenario.id === 'honoraires') { await expect(page.getByRole('toolbar')).toBeVisible(); await expect(page.locator('table').first()).toBeVisible(); }
      if (scenario.id === 'facture-annulee') { await expect(page.getByRole('status')).toContainText('TEST-001'); }
      if (scenario.id === 'ged-format') await expect(page.getByText('Ce format ne peut pas être affiché ici.', {exact:false})).toBeVisible();
      if (scenario.id === 'ged-error') await expect(page.getByText('Fichier fictif indisponible', {exact:false})).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      await expect(page.locator('html')).toHaveClass(new RegExp(theme));
      const screenshot = await page.screenshot({ fullPage: true, animations: 'disabled', caret: 'hide' });
      await info.attach('capture-initiale', { body: screenshot, contentType: 'image/png' });
      const findings = await page.evaluate(() => {
        const controls = Array.from(document.querySelectorAll('button, a[href], input:not([type=hidden]), select, textarea, [role=button]'))
          .filter(el => el.getClientRects().length > 0);
        const metrics = controls.map(el => {
          const box = el.getBoundingClientRect();
          return { tag: el.tagName, text: (el.textContent || '').trim().slice(0, 100), label: el.getAttribute('aria-label'), width: Math.round(box.width), height: Math.round(box.height) };
        });
        return { width: innerWidth, height: innerHeight, documentWidth: document.documentElement.scrollWidth,
          possibleOverflow: document.documentElement.scrollWidth > innerWidth + 1,
          smallTargets: metrics.filter(el => el.width < 24 || el.height < 24),
          touchComfort: metrics.filter(el => el.width < 44 || el.height < 44),
          fontFamily: getComputedStyle(document.body).fontFamily,
          appliedTheme: document.documentElement.className,
          status: 'observations automatiques, pas une certification WCAG',
        };
      });
      await info.attach('observations', { body: JSON.stringify({ scenario: scenario.id, size: size.id, theme, errors, ...findings }, null, 2), contentType: 'application/json' });
      const axeScript = process.env.ARCHIOFFICE_AXE_SCRIPT;
      if (axeScript) {
        await page.addScriptTag({ path: axeScript });
        const axeReport = await page.evaluate(async () => {
          const axe = (window as unknown as { axe: { run: (context: Document, options: object)=>Promise<unknown> } }).axe;
          return axe.run(document, { runOnly: {type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22a','wcag22aa']} });
        });
        await info.attach('axe-wcag', {body:JSON.stringify(axeReport,null,2),contentType:'application/json'});
      } else {
        await info.attach('axe-non-execute',{body:'ARCHIOFFICE_AXE_SCRIPT absent : accessibilité automatisée non évaluée.',contentType:'text/plain'});
      }
      expect(errors).toEqual([]);
      // Initial capture only: approved snapshots and axe-core gate follow validation.
      // Small controls and overflow are observations, since WCAG has exceptions.
    } finally { await context.close(); }
  });
}
