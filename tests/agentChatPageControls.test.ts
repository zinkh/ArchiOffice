// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resetChatThreads } from '../packages/archioffice-agents/src/client/chatThreads';
import AgentChatPage from '../packages/archioffice-agents/src/client/AgentChatPage';

const mocks = vi.hoisted(() => ({ request: vi.fn(), speech: { stop: vi.fn() } }));
vi.mock('../src/lib/api', () => ({ apiFetch: mocks.request }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string, opts?: any) => opts?.name ? `${key} ${opts.name}` : key, i18n: { language: 'fr' } }) }));
vi.mock('../packages/archioffice-agents/src/client/useSpeech', () => ({ useSpeech: () => mocks.speech }));
vi.mock('../packages/archioffice-agents/src/client/useDictation', () => ({ useDictation: () => ({ status: 'idle', supported: false }) }));
vi.mock('../packages/archioffice-agents/src/client/AgentChat', () => ({
  AgentAvatar: () => null,
  MessageBubble: ({ msg }: any) => React.createElement('p', null, msg.content),
  DocumentPicker: ({ attached, onAttach }: any) => React.createElement('div', null,
    React.createElement('button', { onClick: () => onAttach({ id: 'd1', name: 'Plan' }) }, 'attach'),
    React.createElement('span', null, attached.map((d: any) => d.name).join(', '))),
  downloadArtifact: vi.fn(), ARTIFACT_TYPE_LABELS: {}, appendDictated: (a: string, b: string) => a + b,
}));
let root: Root;
let container: HTMLDivElement;
function Probe() {
  const location = useLocation(), navigate = useNavigate();
  return React.createElement(React.Fragment, null, React.createElement('output', null, location.pathname + location.search),
    React.createElement('button', { onClick: () => navigate('/agents/a2/chat') }, 'navigate'));
}
// Deux discussions avec Alex (c1 en cours, c3 archivée), une avec Sophie (c2).
const history: Record<string, string> = { c1: 'Historique a1', c2: 'Historique a2', c3: 'Ancienne discussion' };
const conversation = (id: string) => ({ conversation: { id, agent_id: id === 'c2' ? 'a2' : 'a1' },
  messages: [{ id: `m-${id}`, role: 'assistant', content: history[id], created_at: '2026-10-01' }] });
async function mount(chat: (init: any) => Promise<any>) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
  localStorage.clear();
  mocks.request.mockImplementation(async (url: string, init: any) => {
    if (url === '/api/agents') return [{ id: 'a1', name: 'Alex', is_active: true }, { id: 'a2', name: 'Sophie', is_active: true }];
    if (url === '/api/agent-conversations') return ['c1', 'c2', 'c3'].map(id => ({ id, agent_id: id === 'c2' ? 'a2' : 'a1', title: `Ligne ${id}`, archived: id === 'c3', updated_at: new Date().toISOString() }));
    if (url.endsWith('/resume')) return { ok: true };
    const byId = url.match(/^\/api\/agent-conversations\/(c\d)$/);
    if (byId) return conversation(byId[1]);
    if (url.endsWith('/conversation')) return conversation(url.includes('a1') ? 'c1' : 'c2');
    if (url.endsWith('/chat')) return chat(init);
    return { balance: 100 };
  });
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
  await act(async () => root.render(React.createElement(MemoryRouter, { initialEntries: ['/agents/a1/chat'] },
    React.createElement(Probe), React.createElement(Routes, null,
      React.createElement(Route, { path: '/agents/:id/chat', element: React.createElement(AgentChatPage) })))));
}
const button = (text: string) => [...container.querySelectorAll('button')].find(b => b.textContent === text)!;
async function send(text = 'Préparer le compte rendu') {
  const field = container.querySelector('textarea')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, text);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => (container.querySelector('[aria-label="agent_chat_send"]') as HTMLButtonElement).click());
}
afterEach(async () => { if (root) await act(async () => root.unmount()); container?.remove(); resetChatThreads(); vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals(); });
describe('agent chat wait and colleague controls', () => {
  it('stops waiting and restores the request and attached documents', async () => {
    await mount(init => new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => reject(new DOMException('Stopped', 'AbortError')))));
    await act(async () => button('attach').click());
    await send();
    expect(container.querySelector('textarea')!.value).toBe('');
    await act(async () => button('agent_chat_stop_waiting').click());
    expect(container.querySelector('textarea')!.value).toBe('Préparer le compte rendu');
    expect(container.textContent).toContain('Plan');
    expect(container.textContent).toContain('Historique a1');
    expect(container.textContent).toContain('agent_chat_cancelled');
    expect(localStorage.getItem('agent_chat_draft_c1')).toBe('Préparer le compte rendu');
  });
  it('shows elapsed waiting time and a long-wait message without inventing progress', async () => {
    await mount(init => new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => reject(new DOMException('Stopped', 'AbortError')))));
    vi.useFakeTimers();
    await send();
    await act(async () => vi.advanceTimersByTime(21000));
    expect(container.querySelector('[role="status"]')!.textContent).toBe('agent_chat_waiting_long');
    expect(container.textContent).toContain('21 s');
    await act(async () => button('agent_chat_stop_waiting').click());
  });
  it('keeps the current response visible until the user opens the colleague explicitly', async () => {
    await mount(async () => ({ reply: 'Réponse Alex', consulted: [{ id: 'a2', name: 'Sophie' }] }));
    await send();
    expect(container.textContent).toContain('Réponse Alex');
    expect(container.querySelector('output')!.textContent).toBe('/agents/a1/chat');
    await act(async () => button('agent_chat_view_colleague Sophie').click());
    expect(container.querySelector('output')!.textContent).toBe('/agents/a2/chat');
    expect(container.textContent).toContain('Historique a2');
  });
  it('does not append a late response to another agent conversation', async () => {
    let resolve!: (value: any) => void;
    await mount(() => new Promise(done => { resolve = done; }));
    await send();
    await act(async () => button('navigate').click());
    await act(async () => resolve({ reply: 'Ancienne réponse' }));
    expect(container.textContent).toContain('Historique a2');
    expect(container.textContent).not.toContain('Ancienne réponse');
  });
});

describe('plusieurs discussions à la fois', () => {
  const row = (id: string) => [...container.querySelectorAll('aside li button')].find(b => b.textContent?.includes(`Ligne ${id}`)) as HTMLButtonElement;
  const thread = () => container.querySelector('textarea')!.closest('.lg\\:min-h-0')!.textContent!;

  it('range chaque réponse dans sa discussion, avec deux demandes en cours chez le même agent', async () => {
    const answers = new Map<string, (value: any) => void>();
    await mount(init => new Promise(done => { answers.set(JSON.parse(init.body).conversation_id, done); }));
    await send('Demande une');
    await act(async () => row('c3').click());
    expect(container.querySelector('output')!.textContent).toBe('/agents/a1/chat?discussion=c3');
    expect(thread()).toContain('Ancienne discussion');
    expect(thread()).not.toContain('Demande une');
    expect(container.querySelector('textarea')!.value).toBe('');
    expect(row('c1').textContent).toContain('agent_thread_working');

    // La seconde discussion n'est pas bloquée par la première.
    await send('Demande deux');
    expect([...answers.keys()]).toEqual(['c1', 'c3']);

    await act(async () => answers.get('c1')!({ reply: 'Réponse une' }));
    expect(thread()).not.toContain('Réponse une');
    expect(thread()).toContain('Demande deux');
    expect(row('c1').textContent).toContain('agent_thread_new_reply');

    await act(async () => row('c1').click());
    expect(thread()).toContain('Réponse une');
    expect(thread()).not.toContain('Demande deux');
    expect(row('c1').textContent).not.toContain('agent_thread_new_reply');

    await act(async () => answers.get('c3')!({ reply: 'Réponse deux' }));
    expect(thread()).not.toContain('Réponse deux');
    await act(async () => row('c3').click());
    expect(thread()).toContain('Réponse deux');
  });

  it("rend une demande en échec à sa discussion, pas à celle affichée", async () => {
    let fail!: (error: Error) => void;
    await mount(() => new Promise((_done, reject) => { fail = reject; }));
    await send('Demande une');
    await act(async () => row('c3').click());
    await act(async () => fail(new Error('Panne du service')));
    expect(thread()).not.toContain('Panne du service');
    expect(container.querySelector('textarea')!.value).toBe('');
    await act(async () => row('c1').click());
    expect(thread()).toContain('Panne du service');
    expect(container.querySelector('textarea')!.value).toBe('Demande une');
  });

  it("n'affiche qu'une fois l'échange relu au serveur avant l'arrivée de la réponse", async () => {
    let answer!: (value: any) => void;
    await mount(() => new Promise(done => { answer = done; }));
    await send('Demande une');
    await act(async () => row('c3').click());
    await act(async () => answer({ reply: 'Réponse une', user_message_id: 's1', assistant_message_id: 's2' }));
    const base = mocks.request.getMockImplementation()!;
    mocks.request.mockImplementation(async (url: string, init: any) => {
      const data = await base(url, init);
      return url === '/api/agent-conversations/c1' ? { ...data, messages: [...data.messages,
        { id: 's1', role: 'user', content: 'Demande une', created_at: '2026-10-02' }, { id: 's2', role: 'assistant', content: 'Réponse une', created_at: '2026-10-02' }] } : data;
    });
    await act(async () => row('c1').click());
    expect(thread().split('Réponse une')).toHaveLength(2);
    expect(thread().split('Demande une')).toHaveLength(2);
  });

  it('propose de réessayer quand la discussion ne se charge pas, sans la dire vide', async () => {
    await mount(async () => ({ reply: '' }));
    const base = mocks.request.getMockImplementation()!;
    mocks.request.mockImplementation(async (url: string, init: any) => { if (url.endsWith('/resume')) throw new Error('Offline'); return base(url, init); });
    await act(async () => row('c3').click());
    expect(container.textContent).toContain('agent_thread_load_failed');
    expect(container.textContent).not.toContain('agent_chat_empty');
    expect(container.querySelector('textarea')!.disabled).toBe(true);
    mocks.request.mockImplementation(base);
    await act(async () => button('agent_history_retry').click());
    expect(thread()).toContain('Ancienne discussion');
  });
});
