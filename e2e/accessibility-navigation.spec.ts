import { test, expect } from '@playwright/test';

// Targeted regressions for campaign 10 A-02, using synthetic data only.
// This test must never connect to a real application or Supabase tenant.
const userId = '00000000-0000-4000-8000-000000000001';
const tenantId = '00000000-0000-4000-8000-000000000002';
const stamp = '2026-12-01T10:00:00Z';
const user = { id: userId, aud: 'authenticated', role: 'authenticated', email: 'audit@example.invalid',
  created_at: stamp, updated_at: stamp, email_confirmed_at: stamp,
  app_metadata: { provider: 'email', providers: ['email'], system_role: 'admin' },
  user_metadata: { name: 'Architecte de recette', role: 'admin' }, factors: [] };
const project = { id: '00000000-0000-4000-8000-000000000003', name: 'École de recette fictive',
  client: 'Maître d’ouvrage fictif', status: 'In Progress', budget: 240000,
  start_date: '2026-11-01', end_date: '2027-06-30', project_code: 'AUDIT-001',
  cotraitants_list: [], stakeholders_list: [], lots_list: [], categories_list: [] };
const settings = { id: 'audit-settings', agencyName: 'Cabinet de recette fictif',
  onboardingCompletedAt: stamp, email: user.email };
const fixtures: Record<string, unknown> = {
  '/api/health': { ok: true },
  '/api/me': { system_role: 'admin', role: 'admin', tenantId, mfaEnrollmentRequired: false,
    tenants: [{tenantId, name: settings.agencyName, role: 'Architecte', systemRole: 'admin', isDefault: true, isActive: true}] },
  '/api/settings': settings,
  '/api/billing/status': { plan: 'pro', is_expired: false, trial_ends_at: null },
  '/api/billing/storage': { plan: 'pro', used_bytes: 0, limit_bytes: 10737418240, breakdown: null },
  '/api/admin/is-admin': { isAdmin: false },
  '/api/agent-missions/pending': { review_count: 0, truncated: false, items: [] },
  '/api/agent-changes/pending': { change_count: 0, truncated: false, items: [] },
  '/api/projects': [project],
  '/api/contacts': [{ id: 'audit-contact', first_name: 'Camille', last_name: 'Recette',
    company_name: 'Entreprise fictive', email: 'camille@example.invalid', phone: '', category: 'entreprise' }],
  '/api/team': [{ id: userId, name: 'Architecte de recette', email: user.email, role: 'admin', system_role: 'admin' }],
  '/api/notifications/unread-count': { count: 0 },
  '/api/messages/unread-count': { count: 0 },
  '/api/desktop/v1/capabilities': { enabled: false },
  '/api/external-storage/status': { connected: false, enabled: false },
};
for (const endpoint of ['tasks','meetings','phone-calls','agents','team/join-requests','milestones',
  'tenders','proposals','copilot/suggestions','document-folders','project-templates','project_categories',
  'contact-categories','notes_honoraires','invoices','documents','contrats_moe','shared/projects','notifications','messages']) {
  fixtures['/api/' + endpoint] = [];
}
for (const provider of ['zoho','zoho-books','ragic','odoo','superpdp','chorus-pro']) {
  fixtures['/api/' + provider + '/status'] = { connected: false };
}
const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

for (const theme of ['light', 'dark'] as const) {
  test.describe('Accessibilité navigation — ' + theme, () => {
    test.use({ colorScheme: theme, locale: 'fr-FR', serviceWorkers: 'block' });

    test.beforeEach(async ({ context, baseURL }) => {
      if (!baseURL) throw new Error('URL locale requise');
      const base = new URL(baseURL);
      if (base.protocol !== 'http:' || !['localhost','127.0.0.1'].includes(base.hostname)) {
        throw new Error('URL externe interdite');
      }
      const exp = Math.floor(Date.now() / 1000) + 3600;
      const token = [b64({alg:'HS256',typ:'JWT'}), b64({sub:userId,aud:'authenticated',role:'authenticated',
        aal:'aal1',exp,iat:exp-3600,amr:[{method:'password',timestamp:exp-3600}]}), 'fixture-not-a-valid-signature'].join('.');
      const session = {access_token:token, refresh_token:'fixture-refresh-not-a-secret',
        expires_in:3600, expires_at:exp, token_type:'bearer', user};
      await context.routeWebSocket('**/*', ws => ws.close());
      await context.route('**/*', async route => {
        const req = route.request(), url = new URL(req.url());
        if (url.origin === 'https://placeholder.supabase.co' && url.pathname === '/auth/v1/user') {
          const headers = {'access-control-allow-origin':base.origin,
            'access-control-allow-methods':'GET, OPTIONS','access-control-allow-headers':'*'};
          if (req.method() === 'OPTIONS') return route.fulfill({status:204, headers});
          if (req.method() === 'GET') return route.fulfill({json:user, headers});
        }
        if (url.origin !== base.origin) return route.abort();
        if (!['GET','HEAD'].includes(req.method())) return route.fulfill({status:403,json:{error:'Écriture interdite'}});
        if (url.pathname.startsWith('/api/')) {
          if (Object.hasOwn(fixtures, url.pathname)) return route.fulfill({json:fixtures[url.pathname]});
          return route.fulfill({status:501,json:{error:'API sans fixture : ' + url.pathname}});
        }
        return route.continue();
      });
      await context.addInitScript(({origin,session,theme}) => {
        if (location.origin !== origin) return;
        localStorage.setItem('sb-placeholder-auth-token',JSON.stringify(session));
        localStorage.setItem('vite-ui-theme',theme);
        localStorage.setItem('i18nextLng','fr');
      }, {origin:base.origin,session,theme});
    });

    test('Affaires : noms accessibles, état sélectionné et menu mobile', async ({page},info) => {
      await page.goto('/projects');
      const main = page.locator('main:not(main main)');
      await expect(main.getByText(project.name,{exact:true}).filter({visible:true}).first()).toBeVisible({timeout:30000});
      const group = main.getByRole('group',{name:'Affichage des affaires'});
      const grid = group.getByRole('button',{name:'Afficher en grille'});
      const table = group.getByRole('button',{name:'Afficher en tableau'});
      await expect(grid).toHaveAttribute('aria-pressed','true');
      await expect(table).toHaveAttribute('aria-pressed','false');
      await table.click();
      await expect(table).toHaveAttribute('aria-pressed','true');
      await expect(grid).toHaveAttribute('aria-pressed','false');
      await grid.click();
      await expect(grid).toHaveAttribute('aria-pressed','true');
      if (info.project.use.isMobile) {
        const menu = page.getByRole('button',{name:'Menu de navigation'});
        await expect(menu).toHaveAttribute('aria-expanded','false');
        await menu.click();
        await expect(menu).toHaveAttribute('aria-expanded','true');
      }
    });

    test('Contacts : commandes accessibles même lorsque le texte est masqué', async ({page}) => {
      await page.goto('/contacts');
      const main = page.locator('main:not(main main)');
      await expect(main.getByText(/Entreprise fictive|Camille Recette|Recette Camille/).filter({visible:true}).first()).toBeVisible({timeout:30000});
      for (const name of ['Importer','Exporter','Catégories','Tableau','Détaillée','Ajouter un contact']) {
        await expect(main.getByRole('button',{name,exact:true})).toBeVisible();
      }
      await expect(main.getByRole('combobox',{name:'Catégorie',exact:true})).toBeVisible();
      await main.getByRole('button',{name:'Ajouter un contact',exact:true}).click();
      await expect(page.getByRole('heading',{name:'Ajouter un contact',exact:true})).toBeVisible();
      const form = page.locator('form').filter({has:page.getByLabel(/^Prénom/)});
      await expect(form.getByLabel(/^Prénom/)).toBeVisible();
      await expect(form.getByLabel(/^Nom\s*\*?$/)).toBeVisible();
      await expect(form.getByRole('combobox',{name:'Catégorie',exact:true})).toBeVisible();
      await expect(form.getByLabel('Notes',{exact:true})).toBeVisible();
      await expect(form.getByRole('listbox',{name:/Affaires/})).toBeVisible();
    });
  });
}
