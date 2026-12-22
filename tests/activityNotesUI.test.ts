// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { ActivityNotes } from '../src/components/ActivityNotes';
import { apiFetch } from '../src/lib/api';

vi.mock('../src/lib/api', () => ({ apiFetch: vi.fn() }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

it('conserve le brouillon en cas d’échec et la note après une lecture tardive', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const el = document.createElement('div');
  const root = createRoot(el);
  let resolveInitial!: (rows: unknown[]) => void;
  const initial = new Promise<unknown[]>(resolve => { resolveInitial = resolve; });
  vi.mocked(apiFetch).mockReturnValueOnce(initial)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ id: '1', content: 'Relance', created_at: '2025-01-01' });
  try {
    await act(async () => root.render(createElement(ActivityNotes, { tenderId: 'ao' })));
    const input = el.querySelector('textarea')!;
    const button = el.querySelector('button')!;
    expect(button.disabled).toBe(true);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, 'Relance');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => button.click());
    expect(input.value).toBe('Relance');
    expect(el.querySelector('[role=alert]')).toBeTruthy();
    await act(async () => button.click());
    await act(async () => resolveInitial([]));
    expect(input.value).toBe('');
    expect(el.textContent).toContain('Relance');
    expect(apiFetch).toHaveBeenLastCalledWith('/api/tender-activity-notes', {
      method: 'POST', body: JSON.stringify({ tender_id: 'ao', content: 'Relance' }),
    });
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
