import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../supabase', () => ({ supabase: { auth: { onAuthStateChange: vi.fn() } } }));

const fetchMock = vi.fn(() => Promise.resolve(new Response('{}')));
let store: Record<string, string>;

async function load({ websiteId = 'site-1', offline = '', nav = {}, referrer = '' } = {}) {
  vi.resetModules();
  vi.stubEnv('VITE_UMAMI_WEBSITE_ID', websiteId);
  vi.stubEnv('VITE_OFFLINE_MODE', offline);
  vi.stubGlobal('navigator', { language: 'fr-FR', ...nav });
  vi.stubGlobal('document', { referrer });
  return import('../analytics');
}
const sent = () => fetchMock.mock.calls.map(call => JSON.parse((call as unknown as [string, { body: string }])[1].body).payload);

beforeEach(() => {
  store = {};
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('location', { hostname: 'archioffice.fr' });
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store[k] ?? null,
    setItem: (k: string, v: string) => { store[k] = v; },
    removeItem: (k: string) => { delete store[k]; },
  });
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe('measuredPage', () => {
  it.each(['/depot/secret', '/doe/secret', '/pieces/secret', '/chantier/secret', '/plan/secret', '/reset-password', '/admin', '/admin/tenants/1', '/mcp/authorize', '/constructor', '/inconnu'])(
    'ignore %s, connecté ou non',
    async path => {
      const { measuredPage } = await load();
      expect(measuredPage(path, '?token=secret', false)).toBeNull();
      expect(measuredPage(path, '?token=secret', true)).toBeNull();
    },
  );

  it('distingue l’accueil public du tableau de bord', async () => {
    const { measuredPage } = await load();
    expect(measuredPage('/', '', false)?.url).toBe('/');
    expect(measuredPage('/', '', true)?.url).toBe('/app/dashboard');
  });

  it('retire identifiants et paramètres des outils', async () => {
    const { measuredPage } = await load();
    expect(measuredPage('/tenders/8f2c', '?q=Dupont', true)).toEqual({ url: '/app/tenders', title: "Appels d'offres" });
    expect(measuredPage('/projects/8f2c', '?tab=DET&open=visas:12', true)).toEqual({ url: '/app/projects/det', title: 'Affaire : DET' });
    expect(measuredPage('/projects/8f2c', '?tab=Villa-Dupont', true)?.url).toBe('/app/projects/infos');
  });
});

describe('envoi', () => {
  it('n’envoie que les champs prévus, avec le domaine d’origine sur la première page', async () => {
    const { measuredPage, trackPage } = await load({ referrer: 'https://www.google.com/search?q=dupont' });
    trackPage(measuredPage('/', '?utm_source=x', false));
    trackPage(measuredPage('/', '', false));
    trackPage(measuredPage('/register', '', false));
    expect(sent()).toEqual([
      { website: 'site-1', hostname: 'archioffice.fr', language: 'fr-FR', url: '/', title: 'Site : accueil', referrer: 'https://www.google.com/' },
      { website: 'site-1', hostname: 'archioffice.fr', language: 'fr-FR', url: '/register', title: 'Site : inscription', referrer: '' },
    ]);
  });

  it.each([
    ['sans identifiant de site', { websiteId: '' }],
    ['dans le client hors ligne', { offline: 'true' }],
    ['avec Do Not Track', { nav: { doNotTrack: '1' } }],
    ['avec Global Privacy Control', { nav: { globalPrivacyControl: true } }],
  ])('n’envoie rien %s', async (_label, options) => {
    const { trackPage, trackSignup } = await load(options);
    trackPage({ url: '/', title: 'x' });
    trackSignup();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('respecte l’opposition, puis reprend si elle est levée', async () => {
    const { setAnalyticsOptOut, trackSignup } = await load();
    expect(setAnalyticsOptOut(true)).toBe(true);
    trackSignup();
    expect(fetchMock).not.toHaveBeenCalled();
    setAnalyticsOptOut(false);
    trackSignup();
    expect(sent()[0]).toMatchObject({ url: '/register', name: 'inscription' });
  });

  it('un échec réseau reste sans effet', async () => {
    fetchMock.mockImplementationOnce(() => Promise.reject(new Error('bloqué')));
    const { trackSignup } = await load();
    expect(() => trackSignup()).not.toThrow();
  });
});
