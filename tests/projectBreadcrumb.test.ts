// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProjectBreadcrumb } from '../src/components/ProjectBreadcrumb';
import { SyncStatus } from '../src/components/SyncStatus';
import { getOpenProjectTabs, setProjectTabInfo, useTrackOpenProject } from '../src/lib/openProjectTabs';
import { ProjectTabBar } from '../src/components/projectDetail/ProjectTabBar';
import { useProjectSectionSlot } from '../src/lib/projectSectionSlot';
import { projectSectionLabel } from '../src/lib/projectTabs';
import fr from '../src/locales/fr';
import en from '../src/locales/en';

const env = vi.hoisted(() => ({ offlineBuild: false, linked: false }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../src/lib/authToken', () => ({ isOfflineBuild: () => env.offlineBuild }));
vi.mock('../src/lib/cloudSync', () => ({
  getSyncStatus: async () => ({ linked: env.linked, lastSyncAt: null, pendingPushCount: 0, isOnline: true, lastError: null }),
  triggerSyncNow: vi.fn(),
}));

let root: Root;
let container: HTMLDivElement;

async function mount(element: React.ReactElement) {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root.render(element));
}

function Shell() {
  useTrackOpenProject();
  const { pathname, search } = useLocation();
  return React.createElement(React.Fragment, null, React.createElement(ProjectBreadcrumb), React.createElement('output', null, pathname + search));
}
const at = (path: string) => React.createElement(MemoryRouter, { initialEntries: [path] }, React.createElement(Shell));

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  Object.assign(env, { offlineBuild: false, linked: false });
});
afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('fil d’Ariane de la fiche affaire', () => {
  it('nomme l’affaire et la section, et permet de remonter', async () => {
    await mount(at('/projects/p1?tab=DET'));
    await act(async () => setProjectTabInfo('p1', { name: 'SELIA', code: '2419' }));
    const links = [...container.querySelectorAll('a')];
    expect(links.map(a => a.getAttribute('href'))).toEqual(['/', '/projects', '/projects/p1']);
    expect(links[2].textContent).toBe('2419SELIA');
    expect(container.querySelector('[aria-current="page"]')!.textContent).toBe('project_tab_group_chantier · DET');

    await act(async () => links[2].click());
    expect(container.querySelector('output')!.textContent).toBe('/projects/p1');
    expect(container.querySelector('[aria-current="page"]')!.textContent).toBe('project_tab_group_infos');
  });

  it('mémorise l’affaire ouverte même sans barre d’onglets affichée', async () => {
    await mount(at('/projects/p2?tab=ACT'));
    expect(getOpenProjectTabs().find(tab => tab.id === 'p2')?.path).toBe('/projects/p2?tab=ACT');
  });

  it('accueille le sélecteur de section, sans second sélecteur dans la page', async () => {
    const onChange = vi.fn();
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    const Fiche = () => React.createElement('main', null, React.createElement(ProjectTabBar, {
      activeTab: 'DET', onChange, isChantier: true, chantierTabState: {}, mobileSlot: useProjectSectionSlot(),
    }));
    await mount(React.createElement(MemoryRouter, { initialEntries: ['/projects/p1?tab=DET'] },
      React.createElement(ProjectBreadcrumb), React.createElement(Fiche)));
    const trigger = container.querySelector<HTMLButtonElement>('nav button[aria-haspopup="dialog"]')!;
    expect(trigger.textContent).toBe('project_tab_group_chantier · DET');
    expect(container.querySelector('main button')).toBeNull();
    await act(async () => trigger.click());
    const honos = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(b => b.textContent === 'project_tab_group_honos')!;
    await act(async () => honos.click());
    expect(onChange).toHaveBeenCalledWith('HONOS');
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('reste absent hors d’une fiche affaire', async () => {
    await mount(at('/notifications'));
    expect(container.querySelector('nav')).toBeNull();
  });

  it('retombe sur Infos pour un onglet inconnu et garde les mots entiers', () => {
    const t = (key: string) => key;
    expect(projectSectionLabel('INCONNU', t)).toBe('project_tab_group_infos');
    expect(projectSectionLabel('HONOS', t)).toBe('project_tab_group_honos');
    expect(projectSectionLabel('NOTICES', t)).toBe('project_tab_group_etudes · project_tab_short_notices');
  });
});

describe('indicateur de connexion', () => {
  const badge = () => container.firstElementChild!;

  it('dit « En ligne » sans jargon, avec une explication', async () => {
    await mount(React.createElement(SyncStatus));
    expect(badge().textContent).toBe('sync_online');
    expect(badge().getAttribute('title')).toBe('sync_online_hint');
    for (const locale of [fr, en]) expect(JSON.stringify(locale)).not.toMatch(/"sync_online":"[^"]*local/i);
  });

  it('explique la coupure du réseau', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    await mount(React.createElement(SyncStatus));
    expect(badge().getAttribute('title')).toBe('sync_offline_hint');
  });

  it('réserve « Sur ce poste » au client de bureau non lié au cloud', async () => {
    env.offlineBuild = true;
    await mount(React.createElement(SyncStatus));
    expect(badge().textContent).toBe('sync_on_device');
    await act(async () => root.unmount());
    container.remove();
    env.linked = true;
    await mount(React.createElement(SyncStatus));
    expect(container.textContent).toContain('sync_status_last_sync');
  });
});
