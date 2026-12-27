// @vitest-environment jsdom
// Écran « Ajouter à ArchiOffice » (partage Android) : un partage déjà traité ne s'annonce jamais comme perdu.
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ShareTarget from '../src/pages/ShareTarget';

const mocks = vi.hoisted(() => ({ apiFetch: vi.fn(), openChat: vi.fn(), readShare: vi.fn(), markShareHandled: vi.fn() }));
vi.mock('../src/lib/api', () => ({ apiFetch: mocks.apiFetch }));
vi.mock('../src/lib/authToken', () => ({ getAccessToken: async () => 'jeton' }));
vi.mock('../src/UserContext', () => ({ useUser: () => ({ currentUser: { name: 'Camille' } }) }));
vi.mock('@zinkh/archioffice-agents/client', () => ({ useAgentChat: () => ({ openChat: mocks.openChat }) }));
vi.mock('../src/lib/pendingShare', async original => ({
  ...(await original<typeof import('../src/lib/pendingShare')>()),
  readShare: mocks.readShare, markShareHandled: mocks.markShareHandled,
}));

const LINK = { id: 's1', createdAt: 1, title: 'Pavillon', text: 'https://exemple.fr/a', url: '', files: [] };
let root: Root;
let container: HTMLDivElement;
let path = '';
const Where = () => { path = useLocation().pathname; return null; };
const flush = () => act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); await new Promise(r => setTimeout(r, 0)); });

async function mount() {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root.render(React.createElement(MemoryRouter, { initialEntries: ['/share-target?shareId=s1'] },
    React.createElement(Where),
    React.createElement(Routes, null,
      React.createElement(Route, { path: '/share-target', element: React.createElement(ShareTarget) }),
      React.createElement(Route, { path: '*', element: null })))));
  await flush();
}
const button = (text: string) => [...container.querySelectorAll('button')].find(b => b.textContent?.includes(text))!;
const click = async (text: string) => { await act(async () => button(text).click()); await flush(); };

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  mocks.apiFetch.mockResolvedValue([]);
  mocks.markShareHandled.mockResolvedValue(undefined);
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ id: 'd1' }), { status: 201 })));
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); vi.resetAllMocks(); });

describe('ShareTarget', () => {
  it('ouvre l’écran de rangement quand le partage a déjà été traité, sans message d’erreur', async () => {
    mocks.readShare.mockResolvedValue({ id: 's1', handledAt: 1, destination: '/inspirations' });
    await mount();
    expect(path).toBe('/inspirations');
  });

  it('ouvre une nouvelle discussion et garde la trace du partage', async () => {
    mocks.readShare.mockResolvedValue(LINK);
    await mount();
    await click('Nouvelle discussion');
    expect(mocks.openChat).toHaveBeenCalledExactlyOnceWith(undefined, expect.stringContaining('https://exemple.fr/a'),
      [{ id: 'd1', name: 'Pavillon.txt' }], undefined, { newDiscussion: true });
    expect(mocks.markShareHandled).toHaveBeenCalledWith('s1', '/documents');
    expect(path).toBe('/documents');
  });

  it('ajoute un lien aux inspirations', async () => {
    mocks.readShare.mockResolvedValue(LINK);
    await mount();
    await click('Ajouter aux inspirations');
    const [url, init] = (fetch as any).mock.calls[0];
    expect(url).toBe('/api/inspiration-items');
    expect(Object.fromEntries(init.body.entries())).toMatchObject({ general: '1', source_url: 'https://exemple.fr/a', fetch_preview: '1' });
    expect(mocks.markShareHandled).toHaveBeenCalledWith('s1', '/inspirations');
    expect(container.textContent).toContain('Ajouté aux inspirations');
  });

  it('montre le partage même si la liste des affaires échoue', async () => {
    mocks.apiFetch.mockRejectedValue(new Error('Hors ligne'));
    mocks.readShare.mockResolvedValue(LINK);
    await mount();
    expect(button('Ajouter aux inspirations')).toBeTruthy();
    expect(container.textContent).toContain('La liste des affaires');
  });

  it('garde le partage quand l’envoi échoue', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'Serveur occupé' }), { status: 500 })));
    mocks.readShare.mockResolvedValue(LINK);
    await mount();
    await click('Nouvelle discussion');
    expect(container.textContent).toContain('Serveur occupé');
    expect(mocks.markShareHandled).not.toHaveBeenCalled();
    expect(mocks.openChat).not.toHaveBeenCalled();
  });
});
