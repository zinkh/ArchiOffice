import { test, expect, type Page } from '@playwright/test';

test.use({ locale: 'fr-FR' });

const NOW = Date.now();
const NAMES = ['Plan RDC.pdf', 'Plan R+1.pdf', 'Façades.pdf', 'Coupes.pdf', 'Notice.docx'];
const common = { kind: 'activity', user_id: 'u1', user_name: 'Alice Martin', likes_count: 0, liked: false, comments: [], comments_count: 0 };
const feed = () => [
  ...NAMES.map((name, i) => ({
    ...common, id: `d${i}`, action: `Ajout du document "${name}"`, target: name, target_id: `doc${i}`, target_type: 'document',
    category: 'Documents', project_id: 'p1', project_name: 'Groupe scolaire', created_at: new Date(NOW - (i + 3) * 60_000).toISOString(), unread: i < 4,
  })),
  { ...common, id: 'c1', user_id: 'u2', user_name: 'Bruno Leroy', action: 'Création du contact "Bureau d\'études A"', target: "Bureau d'études A", target_id: 'k1',
    target_type: 'contact', category: 'Contacts', created_at: new Date(NOW - 3_600_000).toISOString(), unread: false },
  { ...common, id: 'm1', kind: 'post', user_id: 'u2', user_name: 'Bruno Leroy', content: 'Les plans sont à relire avant jeudi.', category: 'Messages',
    created_at: new Date(NOW - 7_200_000).toISOString(), unread: false,
    comments: [{ id: 'co1', user_name: 'Alice Martin', content: 'Je m’en occupe.', created_at: new Date(NOW - 7_000_000).toISOString() }], comments_count: 1 },
];

async function open(page: Page, query = '') {
  const likes: string[] = [];
  await page.route(url => url.pathname.startsWith('/api/'), route => {
    const { pathname } = new URL(route.request().url());
    if (pathname === '/api/feed') return route.fulfill({ json: feed() });
    if (pathname.endsWith('/like')) { likes.push(pathname); return route.fulfill({ json: {} }); }
    return route.fulfill({ json: [] });
  });
  await page.goto(`/e2e/fixtures/notifications.html${query}`);
  return likes;
}

for (const [ecran, query] of [['page Notifications', ''], ['tableau de bord', '?widget']]) {
  test(`${ecran} : réunit les documents ajoutés ensemble et déplie le détail`, async ({ page }) => {
    const likes = await open(page, query);
    await expect(page.getByText('Alice Martin a ajouté 5 documents au projet Groupe scolaire')).toBeVisible();
    await expect(page.getByText('Plan RDC.pdf')).toHaveCount(0);

    await page.getByRole('button', { name: 'Voir le détail' }).click();
    for (const name of NAMES) await expect(page.getByText(name)).toBeVisible();
    await page.getByRole('button', { name: 'Masquer le détail' }).click();
    await expect(page.getByText('Plan RDC.pdf')).toHaveCount(0);

    await page.getByRole('button', { name: 'Aimer' }).first().click();
    await expect.poll(() => likes).toEqual(['/api/feed/activities/d4/like']);
    await page.getByRole('button', { name: '1', exact: true }).click();
    await expect.poll(() => likes).toHaveLength(2);
    expect(likes[1]).toBe(likes[0]);
  });
}

test('le nombre de non lus reste celui des activités, et suit le filtre', async ({ page }) => {
  await open(page);
  await expect(page.getByText('4 non lus')).toHaveCount(2);
  await page.getByRole('button', { name: /^Non lus/ }).click();
  await expect(page.getByText('Alice Martin a ajouté 4 documents au projet Groupe scolaire')).toBeVisible();
});

for (const theme of ['light','dark']) {
  test('notifications compactes — '+theme, async ({page,isMobile}, info) => {
    test.skip(isMobile, 'Matrice unique');
    await page.setViewportSize({width:360,height:800});
    await open(page);
    await page.evaluate(dark=>document.documentElement.classList.toggle('dark',dark),theme==='dark');
    await expect(page.getByText('Alice Martin a ajouté 5 documents au projet Groupe scolaire')).toBeVisible();
    for (const name of ['Joindre un fichier','Insérer un lien','Citation','Rafraîchir']) {
      const button=page.getByRole('button',{name,exact:true}).first();
      await expect(button).toBeVisible();
      const rect=await button.boundingBox();
      expect(rect!.width).toBeGreaterThanOrEqual(44);expect(rect!.height).toBeGreaterThanOrEqual(44);
    }
    await page.getByRole('button',{name:/^Non lus/}).click();
    await expect(page.getByText('Alice Martin a ajouté 4 documents au projet Groupe scolaire')).toBeVisible();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBe(0);
    await info.attach('notifications-'+theme+'-360',{body:await page.screenshot({fullPage:true}),contentType:'image/png'});
  });
}
