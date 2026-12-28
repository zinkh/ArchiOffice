import { test, expect, type Page, type Route } from '@playwright/test';
import fs from 'node:fs';

// Le chat vient du module d'agents (dépôt privé) : rien à vérifier quand il n'est pas installé.
test.skip(!fs.existsSync('packages/archioffice-agents/src/client/index.ts'), "Module d'agents absent");
test.use({ locale: 'fr-FR', timezoneId: 'Europe/Paris' });

interface Conversation { id: string; agent_id: string; title: string | null; archived: boolean; project_code: string | null; messages: { id: string; role: string; content: string; created_at: string }[] }
const agents = [
  { id: 'sophie', name: 'Sophie', role_title: 'Secrétaire administrative', avatar_initials: 'SO', avatar_color: '#206bc4', is_active: true },
  { id: 'marc', name: 'Marc', role_title: 'Économiste', avatar_initials: 'MA', avatar_color: '#2fb344', is_active: true },
];
const at = '2026-12-23T09:00:00Z';

/** Serveur réduit : une discussion courante par agent, et des réponses que le test libère quand il veut. */
async function serve(page: Page) {
  const conversations: Conversation[] = [
    { id: 'contact', agent_id: 'sophie', title: 'Ajouter un contact chauffagiste', archived: false, project_code: '2601', messages: [
      { id: 'm1', role: 'user', content: 'Ajouter un contact chauffagiste', created_at: at },
      { id: 'm2', role: 'assistant', content: 'Le contact **Chauffage Exemple** a été ajouté.', created_at: at }] },
    { id: 'mairie', agent_id: 'sophie', title: 'Préparer le courrier à la mairie', archived: true, project_code: '2602', messages: [
      { id: 'm3', role: 'user', content: 'Préparer le courrier à la mairie', created_at: at },
      { id: 'm4', role: 'assistant', content: 'Le brouillon du courrier est prêt.', created_at: at }] },
  ];
  const waiting = new Map<string, (reply: string) => Promise<void>>();
  const find = (id: string) => conversations.find(c => c.id === id)!;
  const current = (agentId: string) => {
    let conv = conversations.find(c => c.agent_id === agentId && !c.archived);
    if (!conv) { conv = { id: `neuve-${conversations.length}`, agent_id: agentId, title: null, archived: false, project_code: null, messages: [] }; conversations.push(conv); }
    return conv;
  };
  const view = (c: Conversation) => ({ conversation: { id: c.id, agent_id: c.agent_id }, messages: c.messages });

  await page.route(url => url.pathname.startsWith('/api/'), (route: Route) => {
    const { pathname } = new URL(route.request().url());
    const [, , root, id, action, sub] = pathname.split('/');
    if (pathname === '/api/agents') return route.fulfill({ json: agents });
    if (pathname === '/api/agents/token-balance') return route.fulfill({ json: { balance_eur_cents: 4553 } });
    if (root === 'agents' && action === 'conversation' && sub === 'new') { current(id).archived = true; return route.fulfill({ json: { ok: true } }); }
    if (root === 'agents' && action === 'conversation') return route.fulfill({ json: view(current(id)) });
    if (root === 'agents' && action === 'chat') {
      const body = route.request().postDataJSON();
      const conv = find(body.conversation_id);
      conv.title ??= body.message;
      waiting.set(conv.id, async reply => {
        const n = conv.messages.length;
        conv.messages.push({ id: `${conv.id}-${n}`, role: 'user', content: body.message, created_at: at }, { id: `${conv.id}-${n + 1}`, role: 'assistant', content: reply, created_at: at });
        await route.fulfill({ json: { reply, conversation_id: conv.id, user_message_id: `${conv.id}-${n}`, assistant_message_id: `${conv.id}-${n + 1}`, remaining_balance: 4500 } });
      });
      return undefined;
    }
    if (root === 'agent-conversations' && action === 'resume') { current(find(id).agent_id).archived = true; find(id).archived = false; return route.fulfill({ json: { ok: true } }); }
    if (root === 'agent-conversations' && id) return route.fulfill({ json: view(find(id)) });
    if (root === 'agent-conversations') return route.fulfill({ json: conversations.filter(c => c.title).map(c => ({ ...c, messages: undefined, agent_name: agents.find(a => a.id === c.agent_id)!.name, updated_at: new Date().toISOString() })) });
    return route.fulfill({ json: [] });
  });
  return { answer: async (id: string, reply: string) => { await expect.poll(() => waiting.has(id)).toBe(true); await waiting.get(id)!(reply); waiting.delete(id); } };
}

const capture = async (page: Page, name: string) => {
  if (!process.env.HELP_SCREENSHOTS) return;
  await page.mouse.move(700, 300);
  await page.waitForTimeout(800); // fin des animations d'arrivée
  await page.screenshot({ path: `${process.env.HELP_SCREENSHOTS}/${name}.png` });
};
const field = (page: Page) => page.getByRole('textbox', { name: "Message à l’agent" });
async function send(page: Page, text: string) {
  await field(page).fill(text);
  await page.getByRole('button', { name: 'Envoyer' }).click();
}

test('deux discussions du même agent avancent en parallèle, chacune avec sa réponse', async ({ page, isMobile }) => {
  test.skip(isMobile, 'La colonne des discussions apparaît sur grand écran.');
  await page.setViewportSize({ width: 1360, height: 800 });
  const server = await serve(page);
  await page.goto('/e2e/fixtures/agent-chat.html');
  const line = (name: string) => page.getByRole('complementary').getByRole('button', { name });
  await expect(page.getByText('Chauffage Exemple')).toBeVisible();
  await send(page, 'Complète la fiche avec le SIRET');
  await expect(line('Ajouter un contact')).toContainText('Réponse en cours');

  await line('Préparer le courrier').click();
  await expect(page.getByText('Le brouillon du courrier est prêt.')).toBeVisible();
  await expect(page.getByText('Complète la fiche avec le SIRET')).toHaveCount(0);
  await send(page, 'Ajoute la date de la visite');

  // Troisième discussion ouverte pendant que les deux autres travaillent.
  await page.getByRole('button', { name: 'Nouvelle discussion' }).click();
  await expect(page.getByText('Pas encore de messages')).toBeVisible();
  await server.answer('contact', 'Le SIRET a été ajouté à la fiche.');
  await expect(line('Ajouter un contact')).toContainText('Nouvelle réponse');
  await expect(page.getByText('Le SIRET a été ajouté à la fiche.')).toHaveCount(0);
  await expect(line('Préparer le courrier')).toContainText('Réponse en cours');
  await capture(page, 'discussions-paralleles');

  await line('Ajouter un contact').click();
  await expect(page.getByText('Le SIRET a été ajouté à la fiche.')).toHaveCount(1);
  await expect(line('Ajouter un contact')).not.toContainText('Nouvelle réponse');
  await server.answer('mairie', 'La date de la visite figure dans le courrier.');
  await expect(page.getByText('La date de la visite figure')).toHaveCount(0);
  await line('Préparer le courrier').click();
  await expect(page.getByText('La date de la visite figure')).toHaveCount(1);
});

test("changer d'écran n'interrompt pas l'agent, et sa réponse est annoncée", async ({ page }) => {
  const server = await serve(page);
  await page.goto('/e2e/fixtures/agent-chat.html');
  await send(page, 'Complète la fiche avec le SIRET');
  await expect(page.getByRole('button', { name: 'Arrêter' })).toBeVisible();
  await page.getByRole('link', { name: "Changer d'écran" }).dispatchEvent('click');
  await expect(page.getByRole('heading', { name: 'Projets' })).toBeVisible();
  await server.answer('contact', 'Le SIRET a été ajouté à la fiche.');
  await expect(page.getByText('Sophie a répondu')).toBeVisible();
  await capture(page, `annonce-reponse-${test.info().project.name}`);
  await page.getByRole('button', { name: 'Ouvrir la discussion' }).click();
  await expect(page.getByText('Le SIRET a été ajouté à la fiche.')).toHaveCount(1);
  await expect(page.getByText('Sophie a répondu')).toHaveCount(0);
});

test('le panneau flottant liste les discussions et passe de l\'une à l\'autre', async ({ page, isMobile }) => {
  test.skip(isMobile, "Sur téléphone, le panneau s'ouvre depuis la barre de raccourcis, absente ici.");
  const server = await serve(page);
  await page.goto('/e2e/fixtures/agent-chat.html?ecran=/projects');
  await page.getByRole('button', { name: 'Assistants IA' }).or(page.locator('.agent-chat-layer').first()).first().click();
  await expect(page.getByText('Chauffage Exemple')).toBeVisible();
  await send(page, 'Complète la fiche avec le SIRET');
  await page.getByRole('button', { name: 'Historique des échanges' }).click();
  await expect(page.getByRole('complementary').getByRole('button', { name: 'Ajouter un contact' })).toContainText('Réponse en cours');
  await capture(page, 'panneau-discussions');
  await page.getByRole('complementary').getByRole('button', { name: 'Préparer le courrier' }).click();
  await expect(page.getByText('Le brouillon du courrier est prêt.')).toBeVisible();
  await server.answer('contact', 'Le SIRET a été ajouté à la fiche.');
  await expect(page.getByRole('button', { name: /une réponse à lire/ })).toBeVisible();
  await expect(page.getByText('Le SIRET a été ajouté à la fiche.')).toHaveCount(0);
});
