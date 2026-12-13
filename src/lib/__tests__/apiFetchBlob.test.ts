import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../authToken', () => ({ getAccessToken: async () => 'jeton-session' }));
vi.mock('../activeTenant', () => ({
  applyTenantHeader: (h: Headers) => { h.set('X-Tenant-Id', 'cabinet-1'); return h; },
  handleTenantRejection: vi.fn(),
}));
vi.mock('../tenantSuspended', () => ({ signalTenantSuspended: vi.fn(), TENANT_SUSPENDED_CODE: 'TENANT_SUSPENDED' }));
vi.mock('../mfaRequired', () => ({ handleMfaRequired: vi.fn(), MFA_REQUIRED_CODE: 'MFA_REQUIRED' }));
vi.mock('../../i18n', () => ({ default: { t: (key: string) => key } }));

import { apiFetchBlob } from '../api';

afterEach(() => { vi.unstubAllGlobals(); });

describe('apiFetchBlob', () => {
  it('envoie le jeton de session et le cabinet, et rend le contenu brut', async () => {
    const fetchMock = vi.fn(async () => new Response('%PDF-1.7', { status: 200, headers: { 'Content-Type': 'application/pdf' } }));
    vi.stubGlobal('window', { fetch: fetchMock });
    const blob = await apiFetchBlob('/api/gmail/messages/m1/attachments/a1?accountId=x');
    expect(await blob.text()).toBe('%PDF-1.7');
    const headers = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].headers as Headers;
    expect(headers.get('Authorization')).toBe('Bearer jeton-session');
    expect(headers.get('X-Tenant-Id')).toBe('cabinet-1');
  });

  it("remonte le message d'erreur du serveur", async () => {
    vi.stubGlobal('window', { fetch: async () => new Response(JSON.stringify({ error: 'Pièce jointe introuvable' }), { status: 404 }) });
    await expect(apiFetchBlob('/api/x')).rejects.toMatchObject({ message: 'Pièce jointe introuvable', status: 404 });
  });
});
