// Un jeton Gmail ou Outlook expiré ne doit pas ressortir en « Bad Request » : message clair et code de reconnexion.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getGmailAccessToken, getOutlookAccessToken, MAIL_REAUTH_REQUIRED } from '../server/mailOAuthTokens';
import { gmailAccessTokenCache, outlookAccessTokenCache } from '../server/mailTokenCache';

const reponse = (status: number, body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status }));

beforeEach(() => {
  process.env.VITE_GOOGLE_CLIENT_ID = 'cid';
  process.env.AZURE_CLIENT_ID = 'aid';
  process.env.AZURE_CLIENT_SECRET = 'asecret';
  gmailAccessTokenCache.clear(); outlookAccessTokenCache.clear();
});
afterEach(() => vi.unstubAllGlobals());

describe('rafraîchissement des jetons de messagerie', () => {
  it('Gmail : invalid_grant (« Bad Request ») devient une demande de reconnexion', async () => {
    vi.stubGlobal('fetch', vi.fn(() => reponse(400, { error: 'invalid_grant', error_description: 'Bad Request' })));
    const err: any = await getGmailAccessToken({ id: 'g1', refresh_token: 'x' }).catch(e => e);
    expect(err.code).toBe(MAIL_REAUTH_REQUIRED);
    expect(err.message).toContain('Gmail');
    expect(err.message).toContain('reconnectez');
    expect(err.message).not.toContain('Bad Request');
  });

  it('Outlook : invalid_grant devient une demande de reconnexion', async () => {
    vi.stubGlobal('fetch', vi.fn(() => reponse(400, { error: 'invalid_grant', error_description: 'AADSTS70000' })));
    const err: any = await getOutlookAccessToken({}, { id: 'o1', refresh_token: 'x' }).catch(e => e);
    expect(err.code).toBe(MAIL_REAUTH_REQUIRED);
    expect(err.message).toContain('Outlook');
  });

  it('une autre erreur garde son message d\'origine', async () => {
    vi.stubGlobal('fetch', vi.fn(() => reponse(400, { error: 'invalid_client', error_description: 'Client inconnu' })));
    const err: any = await getGmailAccessToken({ id: 'g2', refresh_token: 'x' }).catch(e => e);
    expect(err.message).toBe('Client inconnu');
    expect(err.code).toBeUndefined();
  });

  it('un jeton valide est rendu et mis en cache', async () => {
    const f = vi.fn(() => reponse(200, { access_token: 'tok', expires_in: 3600 }));
    vi.stubGlobal('fetch', f);
    expect(await getGmailAccessToken({ id: 'g3', refresh_token: 'x' })).toBe('tok');
    expect(await getGmailAccessToken({ id: 'g3', refresh_token: 'x' })).toBe('tok');
    expect(f).toHaveBeenCalledTimes(1);
  });
});
