// @vitest-environment jsdom
// Colonne d'historique à gauche du chat des agents : classement par date, reprise d'une archive,
// discussion courante sans appel, et lecture en échec jamais présentée comme une liste vide.
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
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

async function mount(onOpen = vi.fn(), currentAgentId = 'a1') {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
  await act(async () => root.render(React.createElement(MemoryRouter, null,
    React.createElement(AgentHistorySidebar, { currentAgentId, refreshKey: 0, onOpen }))));
  await act(async () => { await Promise.resolve(); });
  return onOpen;
}
const item = (text: string) => [...container.querySelectorAll('li button')].find(b => b.textContent?.includes(text))! as HTMLButtonElement;

afterEach(async () => {
  if (root) await act(async () => root.unmount());
  container?.remove(); mocks.request.mockReset(); vi.unstubAllGlobals();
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

  it('reprend une archive puis prévient le chat', async () => {
    mocks.request.mockResolvedValueOnce([row({ id: 'z', title: 'Vieille', archived: true })]).mockResolvedValue([]);
    const onOpen = await mount();
    await act(async () => { item('Vieille').click(); await Promise.resolve(); });
    expect(mocks.request).toHaveBeenCalledWith('/api/agent-conversations/z/resume', { method: 'POST' });
    expect(onOpen).toHaveBeenCalledWith('a1', true);
  });

  it('ne fait rien sur la discussion en cours du même agent', async () => {
    mocks.request.mockResolvedValue([row({ id: 'k', title: 'Courante' })]);
    const onOpen = await mount();
    mocks.request.mockClear();
    await act(async () => { item('Courante').click(); });
    expect(mocks.request).not.toHaveBeenCalled();
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('propose Réessayer sur une lecture en échec, sans dire « aucune discussion »', async () => {
    mocks.request.mockRejectedValue(new Error('Offline'));
    await mount();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('agent_history_load_failed');
    expect(container.textContent).not.toContain('agent_history_sidebar_empty');
    expect(container.textContent).toContain('agent_history_retry');
  });
});
