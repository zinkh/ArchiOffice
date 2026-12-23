// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useConversationReset } from '../packages/archioffice-agents/src/client/useConversationReset';
const mocks = vi.hoisted(() => ({ request: vi.fn(), started: vi.fn(), error: vi.fn() }));
vi.mock('../src/lib/api', () => ({ apiFetch: mocks.request }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
let root: Root;
let container: HTMLDivElement;
function Harness({ agentId = 'a1' }: { agentId?: string }) {
  const { resetConversation, resetBusy } = useConversationReset(agentId, false, mocks.started, mocks.error);
  return React.createElement('button', { onClick: resetConversation, disabled: resetBusy }, 'reset');
}
async function mount() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  mocks.request.mockReset(); mocks.started.mockReset(); mocks.error.mockReset();
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
  await act(async () => root.render(React.createElement(Harness)));
}
const button = () => container.querySelector('button')!;
const pendingRequest = () => {
  let finish!: () => void;
  mocks.request.mockImplementation(() => new Promise<void>(resolve => { finish = resolve; }));
  return () => finish();
};
afterEach(async () => { if (root) await act(async () => root.unmount()); container?.remove(); vi.unstubAllGlobals(); });
describe('nouvelle discussion', () => {
  it('garde la discussion affichée sur un échec du serveur, et permet de réessayer', async () => {
    await mount(); mocks.request.mockRejectedValue(new Error('Offline'));
    await act(async () => button().click());
    expect(mocks.started).not.toHaveBeenCalled();
    expect(mocks.error).toHaveBeenCalledWith('agent_chat_clear_failed');
    expect(button().disabled).toBe(false);
  });
  it('ne bascule qu\'après la confirmation du serveur, sans second envoi pendant l\'attente', async () => {
    await mount(); const finish = pendingRequest();
    await act(async () => button().click());
    expect(mocks.started).not.toHaveBeenCalled();
    await act(async () => button().click()); expect(mocks.request).toHaveBeenCalledTimes(1);
    await act(async () => finish()); expect(mocks.started).toHaveBeenCalledOnce();
  });
  it('ne touche pas à un autre agent ouvert pendant l\'attente', async () => {
    await mount(); const finish = pendingRequest();
    await act(async () => button().click());
    await act(async () => root.render(React.createElement(Harness, { agentId: 'a2' })));
    await act(async () => finish()); expect(mocks.started).not.toHaveBeenCalled();
  });
});
