// @vitest-environment jsdom
// Un contenu partagé depuis le téléphone ouvre une discussion vierge : il ne se dépose jamais dans la précédente.
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { AgentChatProvider, useAgentChat } from '../packages/archioffice-agents/src/client/AgentChat';

const mocks = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('../src/lib/api', () => ({ apiFetch: mocks.request }));
vi.mock('../src/lib/supabase', () => ({ supabase: { auth: { getSession: async () => ({ data: { session: null } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) } } }));
// Référence stable : des effets du chat dépendent de `t`.
vi.mock('react-i18next', () => { const value = { t: (key: string) => key, i18n: { language: 'fr' } }; return { useTranslation: () => value }; });

let root: Root;
let container: HTMLDivElement;
let resetFails = false;
let current = 'ancienne';
const calls: string[] = [];
const flush = () => act(async () => { for (let i = 0; i < 5; i++) await new Promise(r => setTimeout(r, 0)); });

function Opener() {
  const { openChat } = useAgentChat();
  return React.createElement('button', { id: 'partager', onClick: () => openChat(undefined, 'Lien partagé', [{ id: 'd1', name: 'Pavillon.txt' }], undefined, { newDiscussion: true }) });
}

async function share() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  Element.prototype.scrollIntoView = () => {};
  mocks.request.mockImplementation(async (url: string, init?: RequestInit) => {
    calls.push(`${init?.method ?? 'GET'} ${url}`);
    if (url === '/api/agents') return [{ id: 'a1', name: 'Sophie', is_active: true }];
    if (url === '/api/agents/a1/conversation/new') { if (resetFails) throw new Error('Panne'); current = 'neuve'; return { ok: true }; }
    if (url === '/api/agents/a1/conversation') {
      return { conversation: { id: current, agent_id: 'a1' }, messages: current === 'ancienne' ? [{ id: 'm1', role: 'assistant', content: 'PV STRUCT créé', created_at: '2026-01-01' }] : [] };
    }
    return url.includes('balance') ? { balance: 0 } : [];
  });
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
  await act(async () => root.render(React.createElement(MemoryRouter, null, React.createElement(AgentChatProvider, null, React.createElement(Opener)))));
  await flush();
  await act(async () => (container.querySelector('#partager') as HTMLButtonElement).click());
  await flush();
}
const composer = () => [...document.querySelectorAll('textarea')].map(t => t.value);

afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); mocks.request.mockReset(); localStorage.clear(); calls.length = 0; current = 'ancienne'; resetFails = false; });

it('archive la discussion courante avant de lire la nouvelle, puis y dépose le partage', async () => {
  await share();
  const chat = calls.filter(call => call.includes('/conversation'));
  expect(chat).toEqual(['POST /api/agents/a1/conversation/new', 'GET /api/agents/a1/conversation']);
  expect(composer()).toContain('Lien partagé');
  expect(document.body.textContent).toContain('Pavillon.txt');
  expect(document.body.textContent).not.toContain('PV STRUCT créé');
  expect(localStorage.getItem('agent_chat_draft_neuve')).toBe('Lien partagé');
});

it('garde le partage, avec le motif, si la nouvelle discussion ne peut pas s\'ouvrir', async () => {
  resetFails = true;
  await share();
  expect(composer()).toContain('Lien partagé');
  expect(document.body.textContent).toContain('agent_chat_clear_failed');
});
