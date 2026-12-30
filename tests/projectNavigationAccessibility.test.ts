// @vitest-environment jsdom
import React, { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProjectTabBar } from '../src/components/projectDetail/ProjectTabBar';
import { PROJECT_TAB_GROUPS } from '../src/lib/projectTabs';
import fr from '../src/locales/fr';
import en from '../src/locales/en';
import { AutosaveIndicator } from '../src/components/projectDetail/AutosaveIndicator';
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
let root: Root;
let container: HTMLDivElement;
afterEach(async () => { if (root) await act(async () => root.unmount()); container?.remove(); vi.unstubAllGlobals(); });
async function mount(element: React.ReactElement, desktop = true) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', () => ({ matches: desktop, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
  await act(async () => root.render(element));
}
function Tabs() {
  const [activeTab, onChange] = useState('DIAG');
  return React.createElement(ProjectTabBar, { activeTab, onChange, isChantier: true, chantierTabState: {}, panelId: 'project-panel' });
}
describe('project navigation accessibility', () => {
  it('moves and wraps focus with arrows, Home and End in secondary tabs', async () => {
    await mount(React.createElement(Tabs));
    const list = container.querySelectorAll('[role="tablist"]')[1];
    const buttons = [...list.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    const key = async (name: string) => { await act(async () => list.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }))); };
    await key('ArrowRight');
    expect(document.activeElement).toBe(buttons[3]);
    expect(buttons[3].getAttribute('aria-selected')).toBe('true');
    expect(buttons.filter(b => b.tabIndex === 0)).toEqual([buttons[3]]);
    expect(buttons[3].getAttribute('aria-controls')).toBe('project-panel');
    expect(buttons[3].getAttribute('aria-label')).toBe('project_tab_title_ct');
    await key('End'); expect(document.activeElement).toBe(buttons.at(-1));
    await key('ArrowRight'); expect(document.activeElement).toBe(buttons[0]);
    await key('ArrowLeft'); expect(document.activeElement).toBe(buttons.at(-1));
    await key('Home'); expect(document.activeElement).toBe(buttons[0]);
  });
  it('lists sub-sections by short title, with the mission code apart and no monospace', async () => {
    await mount(React.createElement(Tabs), false);
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]')!.click());
    const sheet = document.querySelector('[role="dialog"]')!;
    const rows = [...sheet.querySelectorAll('button')].map(b => b.textContent);
    expect(rows).toContain('project_tab_short_inspiration');
    expect(rows).toContain('project_tab_short_tableau');
    expect(rows).toContain('project_tab_short_detDET');
    expect(sheet.querySelector('.font-mono')).toBeNull();
  });
  it('puts the open-item count on the tab of the current phase and on its family only', async () => {
    const bar = (openItems: { type: 'taches' | 'remarques' | 'reserves'; count: number }) => React.createElement(ProjectTabBar, {
      activeTab: 'DET', onChange: vi.fn(), isChantier: true, chantierTabState: {}, openItems,
    });
    await mount(bar({ type: 'remarques', count: 7 }));
    const badged = () => [...container.querySelectorAll('[role="tab"]')].filter(b => b.querySelector('.rounded-full')).map(b => b.textContent);
    expect(badged()).toHaveLength(2);
    expect(badged()[0]).toContain('project_tab_group_chantier');
    expect(badged()[1]).toMatch(/^DET/);
    expect(container.querySelector('[aria-label="project_tab_title_det, project_tab_open_remarques"]')).not.toBeNull();
    await act(async () => root.render(bar({ type: 'taches', count: 3 })));
    expect(badged()).toEqual([expect.stringContaining('project_tab_group_taches')]);
    await act(async () => root.render(bar({ type: 'reserves', count: 0 })));
    expect(badged()).toEqual([]);
  });
  it('has a short title in both languages for every grouped tab', () => {
    const keys = PROJECT_TAB_GROUPS.filter(g => g.tabs.length > 1).flatMap(g => g.tabs)
      .map(tab => `project_tab_short_${tab.toLowerCase()}`);
    for (const locale of [fr, en]) {
      const strings = JSON.stringify(locale);
      expect(keys.filter(key => !strings.includes(`"${key}"`))).toEqual([]);
    }
  });
  it('keeps invalid-autosave alert text accessible at mobile widths', async () => {
    await mount(React.createElement(AutosaveIndicator, { status: 'invalid', onRetry: vi.fn() }));
    const alert = container.querySelector('[role="alert"]')!;
    const label = alert.querySelector('span')!;
    expect(label.textContent).toBe('projectdetail_autosave_name_required');
    expect(label.classList.contains('sr-only')).toBe(true);
    expect(label.classList.contains('hidden')).toBe(false);
  });
});
