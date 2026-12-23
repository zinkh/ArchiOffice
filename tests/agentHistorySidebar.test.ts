// @vitest-environment jsdom
// Colonne d'historique à gauche du chat des agents : classement par date, reprise d'une archive,
// discussion courante sans appel, et lecture en échec jamais présentée comme une liste vide.
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { receiveThread, resetChatThreads, sendInThread, setDraft } from '../packages/archioffice-agents/src/client/chatThreads';
import { AgentHistorySidebar } from '../packages/archioffice-agents/src/client/AgentHistorySidebar';

const mocks = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('../src/lib/api', () => ({ apiFetch: mocks.request }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

let root: Root;
let container: HTMLDivElement;
const now = Date.now();
const row = (over: Record<string, unknown>) => ({
  id: 'c', agent_id: 'a1', agent_name: 'Sophie', project_name: null, project_code: null,
  title: 'Titre', last_message_preview: null, archived: false, updated_at: new Date(now).toISOString(), ...over,
});

async function mount(onOpen = vi.fn(), currentConversationId: string | null = 'k') {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
  await act(async () => root.render(React.createElement(MemoryRouter, null,
    React.createElement(AgentHistorySidebar, { currentConversationId, onOpen }))));
  await act(async () => { await Promise.resolve(); });
  return onOpen;
}
const item = (text: string) => [...container.querySelectorAll('li button')].find(b => b.textContent?.includes(text))! as HTMLButtonElement;

afterEach(async () => {
  if (root) await act(async () => root.unmount());
  container?.remove(); resetChatThreads(); mocks.request.mockReset(); vi.unstubAllGlobals();
});

describe('AgentHistorySidebar', () => {
  it('regroupe les discussions par ancienneté', async () => {
    mocks.request.mockResolvedValue([
      row({ id: '1', title: 'Récente' }),
      row({ id: '2', title: 'Ancienne', archived: true, updated_at: new Date(now - 40 * 86_400_000).toISOString() }),
    ]);
    await mount();
    const titres = [...container.querySelectorAll('h3')].map(h => h.textContent);
    expect(titres).toEqual(['agent_history_bucket_today', 'agent_history_bucket_older']);
  });

  it('demande au chat d\'ouvrir la discussion cliquée, y compris une autre du même agent', async () => {
    mocks.request.mockResolvedValue([row({ id: 'z', title: 'Vieille', archived: true })]);
    const onOpen = await mount();
    await act(async () => item('Vieille').click());
    expect(onOpen).toHaveBeenCalledExactlyOnceWith('a1', 'z');
  });

  it('ne fait rien sur la discussion affichée', async () => {
    mocks.request.mockResolvedValue([row({ id: 'k', title: 'Affichée' })]);
    const onOpen = await mount();
    await act(async () => { item('Affichée').click(); });
    expect(item('Affichée').getAttribute('aria-current')).toBe('true');
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('signale la discussion où un agent travaille, puis sa nouvelle réponse', async () => {
    let answer!: (value: unknown) => void;
    mocks.request.mockImplementation((url: string) => url.endsWith('/chat')
      ? new Promise(resolve => { answer = resolve; }) : Promise.resolve([row({ id: 'k', title: 'Affichée' })]));
    await mount();
    // Première question d'une discussion que le serveur ne liste pas encore.
    await act(async () => { receiveThread('neuve', 'a1', [], 0); setDraft('neuve', 'Relancer le BET'); void sendInThread('neuve', { agentName: 'Sophie' }); });
    expect(item('Relancer le BET').textContent).toContain('agent_thread_working');
    mocks.request.mockResolvedValue([row({ id: 'neuve', title: 'Relancer le BET' }), row({ id: 'k', title: 'Affichée' })]);
    await act(async () => { answer({ reply: 'Fait' }); });
    expect(item('Relancer le BET').textContent).toContain('agent_thread_new_reply');
    expect(item('Affichée').textContent).not.toContain('agent_thread');
  });

  it('propose Réessayer sur une lecture en échec, sans dire « aucune discussion »', async () => {
    mocks.request.mockRejectedValue(new Error('Offline'));
    await mount();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('agent_history_load_failed');
    expect(container.textContent).not.toContain('agent_history_sidebar_empty');
    expect(container.textContent).toContain('agent_history_retry');
  });
});
