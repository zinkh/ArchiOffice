import { test, expect } from '@playwright/test';
import type { ArticleBibliotheque, Referentiels } from '../src/types/library';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, mkdirSync, copyFileSync, symlinkSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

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


const baseline = 'c29bc0ffa6596e7af20e9334bebb59214d0caf72';
test('comparatif réel bibliothèque avant/après — 3 tailles et 2 thèmes', async ({ browser, baseURL }, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'Comparatif exécuté une fois sur Chromium.');
  test.setTimeout(240_000);
  if (!baseURL || new URL(baseURL).hostname !== '127.0.0.1') throw new Error('Local only');
  const root = process.cwd();
  const temp = mkdtempSync(join(tmpdir(), 'archioffice-visual-'));
  const before = join(temp, 'before');
  const port = 4189;
  let server: ChildProcess | undefined;
  try {
    execFileSync('git', ['fetch', '--no-tags', 'origin', baseline], { cwd: root, timeout: 60000 });
    execFileSync('git', ['worktree', 'add', '--detach', before, baseline], { cwd: root, timeout: 60000 });
    symlinkSync(resolve(root, 'node_modules'), join(before, 'node_modules'), 'dir');
    mkdirSync(join(before, 'e2e/fixtures'), { recursive: true });
    for (const name of ['library-accessibility.html', 'library-accessibility.tsx'])
      copyFileSync(join(root, 'e2e/fixtures', name), join(before, 'e2e/fixtures', name));
    server = spawn(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { cwd: before, env: { ...process.env, VITE_SUPABASE_URL: 'https://placeholder.supabase.co', VITE_SUPABASE_ANON_KEY: 'placeholder_anon_key' }, stdio: 'ignore' });
    const oldOrigin = 'http://127.0.0.1:' + port;
    await expect.poll(async () => { try { return (await fetch(oldOrigin + '/e2e/fixtures/library-accessibility.html')).ok; } catch { return false; } }, { timeout: 60000 }).toBe(true);
    for (const [size, viewport] of Object.entries({ desktop: { width: 1440, height: 900 }, tablette: { width: 768, height: 1024 }, mobile: { width: 360, height: 800 } })) {
      for (const theme of ['light', 'dark'] as const) {
        for (const [version, origin] of [['avant', oldOrigin], ['apres', new URL(baseURL).origin]]) {
          const context = await browser.newContext({ viewport, locale: 'fr-FR', colorScheme: theme, serviceWorkers: 'block', reducedMotion: 'reduce' });
          try {
            await context.routeWebSocket('**/*', ws => ws.close());
            await context.route('**/*', async route => {
              const url = new URL(route.request().url());
              if (url.origin !== origin || !['GET','HEAD'].includes(route.request().method())) return route.abort();
              if (url.pathname === '/api/referentiels') return route.fulfill({ json: refs });
              if (url.pathname === '/api/price-library/repartition') return route.fulfill({ json: { total: 1, clauses: 0, parCorpsEtat: { fictif: 1 }, parDtu: { 'DTU FICTIF': 1 }, parOrigine: { saisie: 1 } } });
              if (url.pathname === '/api/price-library') return route.fulfill({ json: [item] });
              if (url.pathname === '/api/price-library/article-fictif/prix') return route.fulfill({ json: { observations: [], stats: { nombre: 0, min: null, mediane: null, max: null } } });
              if (url.pathname.startsWith('/api/')) return route.fulfill({ status: 501 });
              return route.continue();
            });
            await context.addInitScript(t => { localStorage.setItem('i18nextLng', 'fr'); localStorage.setItem('vite-ui-theme', t); }, theme);
            const page = await context.newPage();
            await page.goto(origin + '/e2e/fixtures/library-accessibility.html');
            await page.getByText(title, { exact: true }).first().click({ timeout: 30000 });
            await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
            await page.evaluate(() => document.fonts.ready);
            await info.attach(size + '-' + theme + '-' + version, { body: await page.screenshot({ fullPage: true, animations: 'disabled' }), contentType: 'image/png' });
          } finally { await context.close(); }
        }
      }
    }
  } finally {
    server?.kill();
    try { execFileSync('git', ['worktree', 'remove', '--force', before], { cwd: root }); } catch { /* temporary worktree only */ }
    rmSync(temp, { recursive: true, force: true });
  }
});
