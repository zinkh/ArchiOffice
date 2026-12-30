// Phase 7 batch 14: end-to-end Supertest coverage for the domains extracted
// into server/routes/{zohoInvoice,zohoBooks}.ts — confirms the extraction
// didn't change behavior. Zoho Invoice uses axios (spied directly);
// Zoho Books uses the global fetch (stubbed like contactSync/billing).
// Both only ever touch invoices.status/zoho_invoice_id, never invoice
// content, so no invoice-creation logic is exercised here.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import axios from 'axios';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';
import { decryptSecretMaybe } from '../server/secretsCrypto';

let app: Express;
// Sans la liste des taxes, une facture avec TVA n'est plus envoyée (server/connectorTotals.ts).
const TAXES_ZOHO = { data: { taxes: [{ tax_id: 'T20', tax_percentage: 20 }] } };

beforeAll(async () => {
  app = await getTestApp();
});

describe('Zoho Invoice', () => {
  // fakeSupabaseAdmin is one module-level instance shared by every test in this
  // file (see tests/testServer.ts) — breakTable() must not leak past the test
  // that set it.
  afterEach(() => { vi.restoreAllMocks(); fakeSupabaseAdmin.unbreakTable('invoices'); });

  it('reports connected/has_credentials from settings', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    fakeSupabaseAdmin.seed('settings', [{ tenant_id: tenantId, zoho_client_id: 'cid', zoho_client_secret: 'sec', zoho_org_id: 'org', zoho_refresh_token: 'rt' }]);

    const res = await request(app).get('/api/zoho/status').set(authHeader(token));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ connected: true, has_credentials: true });
  });

  it('requires credentials before starting the OAuth flow', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    fakeSupabaseAdmin.seed('settings', [{ tenant_id: tenantId }]);

    const res = await request(app).get('/api/zoho/auth').set(authHeader(token));
    expect(res.status).toBe(400);
  });

  it('returns the Zoho consent URL as JSON, with a one-time state nonce (not the bare tenantId)', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    fakeSupabaseAdmin.seed('settings', [{ tenant_id: tenantId, zoho_client_id: 'cid', zoho_client_secret: 'sec', zoho_org_id: 'org' }]);

    // Called via an authenticated fetch (not a bare `window.location.href` navigation,
    // which can't carry the JWT) — the frontend then navigates to the returned URL.
    const res = await request(app).get('/api/zoho/auth').set(authHeader(token));
    expect(res.status).toBe(200);
    const url = new URL(res.body.url);
    expect(url.origin + url.pathname).toBe('https://accounts.zoho.com/oauth/v2/auth');
    const state = url.searchParams.get('state');
    expect(state).toBeTruthy();
    expect(state).not.toBe(tenantId); // a bare tenantId as state would let anyone replay another tenant's id
  });

  it('completes the callback (no auth header, matching Zoho\'s bare redirect) using a state minted by /api/zoho/auth', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    fakeSupabaseAdmin.seed('settings', [{ tenant_id: tenantId, zoho_client_id: 'cid', zoho_client_secret: 'sec', zoho_org_id: 'org' }]);
    vi.spyOn(axios, 'post').mockResolvedValue({ data: { refresh_token: 'new-refresh-token' } } as any);

    const authRes = await request(app).get('/api/zoho/auth').set(authHeader(token));
    const state = new URL(authRes.body.url).searchParams.get('state')!;

    // No Authorization header here — this route is in AUTH_EXEMPT because Zoho's
    // redirect back is a bare browser navigation that can't carry one.
    const res = await request(app).get('/api/zoho/callback').query({ code: 'abc', state });
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe('/settings?zoho_connected=1');
    expect(decryptSecretMaybe(fakeSupabaseAdmin.getTable('settings').find(s => s.tenant_id === tenantId)?.zoho_refresh_token)).toBe('new-refresh-token');
  });

  // The nonce has to be readable by whichever instance the provider's redirect
  // lands on: /auth and /callback are separate requests, and behind the load
  // balancer they need not hit the same container. Asserting the row itself
  // (not just that the round trip works) is what distinguishes the shared store
  // from the per-process fallback, which would pass the round trip either way.
  it('persists the state nonce to oauth_states and spends it on use', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    fakeSupabaseAdmin.seed('settings', [{ tenant_id: tenantId, zoho_client_id: 'cid', zoho_client_secret: 'sec', zoho_org_id: 'org' }]);
    vi.spyOn(axios, 'post').mockResolvedValue({ data: { refresh_token: 'rt' } } as any);

    const authRes = await request(app).get('/api/zoho/auth').set(authHeader(token));
    const state = new URL(authRes.body.url).searchParams.get('state')!;

    const stored = fakeSupabaseAdmin.getTable('oauth_states').find(r => r.state === state);
    expect(stored).toBeTruthy();
    expect(stored?.tenant_id).toBe(tenantId);
    expect(new Date(stored!.expires_at).getTime()).toBeGreaterThan(Date.now());

    await request(app).get('/api/zoho/callback').query({ code: 'abc', state });

    // Single-use: the row is gone, so a replay finds nothing.
    expect(fakeSupabaseAdmin.getTable('oauth_states').find(r => r.state === state)).toBeUndefined();
  });

  it('rejects a callback with an unknown or reused state (CSRF/replay protection)', async () => {
    const res = await request(app).get('/api/zoho/callback').query({ code: 'abc', state: 'not-a-real-nonce' });
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe('/settings?zoho_error=expired_state');

    // Same nonce used twice — the second attempt must fail even with a valid code.
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    fakeSupabaseAdmin.seed('settings', [{ tenant_id: tenantId, zoho_client_id: 'cid', zoho_client_secret: 'sec', zoho_org_id: 'org' }]);
    vi.spyOn(axios, 'post').mockResolvedValue({ data: { refresh_token: 'rt' } } as any);
    const authRes = await request(app).get('/api/zoho/auth').set(authHeader(token));
    const state = new URL(authRes.body.url).searchParams.get('state')!;

    const first = await request(app).get('/api/zoho/callback').query({ code: 'abc', state });
    expect(first.status).toBe(302);
    expect(first.headers.location).toBe('/settings?zoho_connected=1');

    const replay = await request(app).get('/api/zoho/callback').query({ code: 'abc', state });
    expect(replay.status).toBe(302);
    expect(replay.headers.location).toBe('/settings?zoho_error=expired_state');
  });

  it('disconnects, clearing the refresh token', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    fakeSupabaseAdmin.seed('settings', [{ tenant_id: tenantId, zoho_refresh_token: 'rt' }]);

    const res = await request(app).delete('/api/zoho/disconnect').set(authHeader(token));
    expect(res.status).toBe(200);
    expect(fakeSupabaseAdmin.getTable('settings').find(s => s.tenant_id === tenantId)?.zoho_refresh_token).toBeNull();
  });

  // Zoho can refuse the exchange either with a 200 + { error } body or with a
  // non-2xx that axios throws on. Both used to collapse into `zoho_error=1`,
  // which told the admin nothing about which console setting was wrong.
  it('forwards Zoho\'s error code when the token exchange is refused (200 body)', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    fakeSupabaseAdmin.seed('settings', [{ tenant_id: tenantId, zoho_client_id: 'cid', zoho_client_secret: 'sec', zoho_org_id: 'org' }]);
    const authRes = await request(app).get('/api/zoho/auth').set(authHeader(token));
    const state = new URL(authRes.body.url).searchParams.get('state')!;
    vi.spyOn(axios, 'post').mockResolvedValue({ data: { error: 'invalid_code' } } as any);

    const res = await request(app).get('/api/zoho/callback').query({ code: 'abc', state });
    expect(res.headers.location).toBe('/settings?zoho_error=invalid_code');
    expect(fakeSupabaseAdmin.getTable('settings').find(s => s.tenant_id === tenantId)?.zoho_refresh_token).toBeUndefined();
  });

  it('forwards Zoho\'s error code when the token endpoint returns a non-2xx', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    fakeSupabaseAdmin.seed('settings', [{ tenant_id: tenantId, zoho_client_id: 'cid', zoho_client_secret: 'sec', zoho_org_id: 'org' }]);
    const authRes = await request(app).get('/api/zoho/auth').set(authHeader(token));
    const state = new URL(authRes.body.url).searchParams.get('state')!;
    vi.spyOn(axios, 'post').mockRejectedValue(
      Object.assign(new Error('Request failed with status code 400'), { response: { status: 400, data: { error: 'invalid_client' } } }),
    );

    const res = await request(app).get('/api/zoho/callback').query({ code: 'abc', state });
    expect(res.headers.location).toBe('/settings?zoho_error=invalid_client');
  });

  // An upstream message must not be able to inject arbitrary text into the URL
  // the browser is redirected to.
  it('degrades an unrecognised error shape to a generic code', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    fakeSupabaseAdmin.seed('settings', [{ tenant_id: tenantId, zoho_client_id: 'cid', zoho_client_secret: 'sec', zoho_org_id: 'org' }]);
    const authRes = await request(app).get('/api/zoho/auth').set(authHeader(token));
    const state = new URL(authRes.body.url).searchParams.get('state')!;
    vi.spyOn(axios, 'post').mockResolvedValue({ data: { error: 'boom&injected=1 <script>' } } as any);

    const res = await request(app).get('/api/zoho/callback').query({ code: 'abc', state });
    expect(res.headers.location).toBe('/settings?zoho_error=1');
  });

  // The refresh failure reaches the browser through /api/zoho/sync's error
  // body; it used to JSON.stringify Zoho's whole response, echoing the
  // client_id and the rest of the request back with it.
  it('reports a failed token refresh without echoing the raw Zoho response', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    fakeSupabaseAdmin.seed('settings', [{ tenant_id: tenantId, zoho_refresh_token: 'rt', zoho_client_id: 'secret-client-id', zoho_client_secret: 'sec', zoho_org_id: 'org' }]);
    vi.spyOn(axios, 'post').mockResolvedValue({ data: { error: 'invalid_code' } } as any);

    const res = await request(app).post('/api/zoho/sync').set(authHeader(token));
    expect(res.status).toBe(500);
    expect(res.body.error).toContain('invalid_code');
    expect(res.body.error).not.toContain('secret-client-id');
  });

  it('requires being connected before syncing', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    fakeSupabaseAdmin.seed('settings', [{ tenant_id: tenantId }]);

    const res = await request(app).post('/api/zoho/sync').set(authHeader(token));
    expect(res.status).toBe(400);
  });

  it('pushes an unsynced invoice and pulls a status update, tenant-scoped', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    fakeSupabaseAdmin.seed('settings', [{ tenant_id: tenantId, zoho_refresh_token: 'rt', zoho_client_id: 'cid', zoho_client_secret: 'sec', zoho_org_id: 'org' }]);
    fakeSupabaseAdmin.seed('invoices', [
      { id: 'inv-new', tenant_id: tenantId, description: 'Honoraires phase 1', amount: 5000, zoho_invoice_id: null },
      { id: 'inv-synced', tenant_id: tenantId, zoho_invoice_id: 'zoho-existing', status: 'Draft' },
    ]);

    vi.spyOn(axios, 'post').mockImplementation(async (url: string) => {
      if (url.includes('/oauth/v2/token')) return { data: { access_token: 'tok', expires_in: 3600 } } as any;
      if (url.endsWith('/contacts')) return { data: { contact: { contact_id: 'cust-1' } } } as any;
      if (url.endsWith('/invoices')) return { data: { invoice: { invoice_id: 'zoho-new' } } } as any;
      return { data: {} } as any;
    });
    vi.spyOn(axios, 'get').mockImplementation(async (url: string) => {
      if (url.endsWith('/settings/taxes')) return TAXES_ZOHO as any;
      if (url.endsWith('/contacts')) return { data: { contacts: [] } } as any;
      if (url.endsWith('/invoices')) return { data: { invoices: [{ invoice_id: 'zoho-existing', status: 'paid' }] } } as any;
      return { data: {} } as any;
    });

    const res = await request(app).post('/api/zoho/sync').set(authHeader(token));
    expect(res.status).toBe(200);
    expect(res.body.pushed).toBe(1);
    expect(res.body.pulled).toBe(1);
    expect(fakeSupabaseAdmin.getTable('invoices').find(i => i.id === 'inv-new')?.zoho_invoice_id).toBe('zoho-new');
    expect(fakeSupabaseAdmin.getTable('invoices').find(i => i.id === 'inv-synced')?.status).toBe('Paid');
  });

  // Chaque ligne facturée doit être inscrite au catalogue d'articles (Items)
  // de Zoho, pas seulement portée comme une ligne libre sur cette facture —
  // voir getOrCreateZohoItem/buildZohoLineItemsWithArticles.
  it('inscrit la ligne facturée dans les articles Zoho (Items), recherchés par nom exact avant création', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    fakeSupabaseAdmin.seed('settings', [{ tenant_id: tenantId, zoho_refresh_token: 'rt', zoho_client_id: 'cid', zoho_client_secret: 'sec', zoho_org_id: 'org' }]);
    fakeSupabaseAdmin.seed('invoices', [{ id: 'inv-item', tenant_id: tenantId, description: 'Honoraires ESQ', amount: 1000, zoho_invoice_id: null }]);

    const itemSearchNames: string[] = [];
    let itemCreatePayload: any = null;
    let pushedLineItems: any = null;
    vi.spyOn(axios, 'post').mockImplementation(async (url: string, body: any) => {
      if (url.includes('/oauth/v2/token')) return { data: { access_token: 'tok', expires_in: 3600 } } as any;
      if (url.endsWith('/contacts')) return { data: { contact: { contact_id: 'cust-1' } } } as any;
      if (url.endsWith('/items')) { itemCreatePayload = body; return { data: { item: { item_id: 'item-new' } } } as any; }
      if (url.endsWith('/invoices')) { pushedLineItems = body.line_items; return { data: { invoice: { invoice_id: 'zoho-new' } } } as any; }
      return { data: {} } as any;
    });
    vi.spyOn(axios, 'get').mockImplementation(async (url: string, config: any) => {
      if (url.endsWith('/settings/taxes')) return TAXES_ZOHO as any;
      if (url.endsWith('/contacts')) return { data: { contacts: [] } } as any;
      if (url.endsWith('/items')) { itemSearchNames.push(config.params.name); return { data: { items: [] } } as any; }
      if (url.endsWith('/invoices')) return { data: { invoices: [] } } as any;
      return { data: {} } as any;
    });

    const res = await request(app).post('/api/zoho/sync').set(authHeader(token));
    expect(res.body.pushed).toBe(1);
    // Aucune affaire rattachée ici (le projet n'est pas résolu par la relation
    // imbriquée dans ce banc de test — voir tests/fakeSupabaseAdmin.ts), donc
    // l'article garde le seul intitulé de la ligne — c'est zohoItemIdentity()
    // qui porte, elle, la logique d'affaire (tests/zohoSync.test.ts).
    expect(itemSearchNames).toContain('Honoraires ESQ');
    expect(itemCreatePayload).toMatchObject({ name: 'Honoraires ESQ', rate: 1000 });
    expect(pushedLineItems[0].item_id).toBe('item-new');
  });

  it('rapatrie le numéro attribué par Zoho sur une facture sans numéro, et laisse intact celui d\'une facture déjà numérotée', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    fakeSupabaseAdmin.seed('settings', [{ tenant_id: tenantId, zoho_refresh_token: 'rt', zoho_client_id: 'cid', zoho_client_secret: 'sec', zoho_org_id: 'org' }]);
    fakeSupabaseAdmin.seed('invoices', [
      { id: 'inv-nonum', tenant_id: tenantId, description: 'Sans numéro', amount: 100, invoice_number: null, zoho_invoice_id: null },
      { id: 'inv-num', tenant_id: tenantId, description: 'Numérotée', amount: 200, invoice_number: 'FAC-2026-007', zoho_invoice_id: null },
    ]);

    const payloads: any[] = [];
    vi.spyOn(axios, 'post').mockImplementation(async (url: string, body: any) => {
      if (url.includes('/oauth/v2/token')) return { data: { access_token: 'tok', expires_in: 3600 } } as any;
      if (url.endsWith('/contacts')) return { data: { contact: { contact_id: 'cust-1' } } } as any;
      if (url.endsWith('/items')) return { data: { item: { item_id: 'item-1' } } } as any;
      if (url.endsWith('/invoices')) {
        payloads.push(body);
        // Zoho répond avec SON numéro : seul celui d'une facture sans numéro local doit être retenu.
        return { data: { invoice: { invoice_id: `zoho-${payloads.length}`, invoice_number: `ZOHO-${payloads.length}` } } } as any;
      }
      return { data: {} } as any;
    });
    vi.spyOn(axios, 'get').mockImplementation(async (url: string) => {
      if (url.endsWith('/settings/taxes')) return TAXES_ZOHO as any;
      if (url.endsWith('/contacts')) return { data: { contacts: [] } } as any;
      if (url.endsWith('/items')) return { data: { items: [] } } as any;
      if (url.endsWith('/invoices')) return { data: { invoices: [] } } as any;
      return { data: {} } as any;
    });

    const res = await request(app).post('/api/zoho/sync').set(authHeader(token));
    expect(res.body.pushed).toBe(2);

    // Aucun numéro n'est envoyé pour la facture sans numéro, celui de l'autre l'est.
    expect(payloads.filter((p) => p.invoice_number === undefined)).toHaveLength(1);
    expect(payloads.filter((p) => p.invoice_number === 'FAC-2026-007')).toHaveLength(1);

    const rows = fakeSupabaseAdmin.getTable('invoices');
    const nonum = rows.find((r: any) => r.id === 'inv-nonum');
    const num = rows.find((r: any) => r.id === 'inv-num');
    expect(nonum?.invoice_number).toMatch(/^ZOHO-\d$/);
    expect(nonum?.zoho_invoice_id).toBeTruthy();
    expect(num?.invoice_number).toBe('FAC-2026-007');
    expect(num?.zoho_invoice_id).toBeTruthy();
  });

  it('réutilise un article Zoho déjà existant au lieu d\'en créer un doublon quand le nom correspond exactement', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    fakeSupabaseAdmin.seed('settings', [{ tenant_id: tenantId, zoho_refresh_token: 'rt', zoho_client_id: 'cid', zoho_client_secret: 'sec', zoho_org_id: 'org' }]);
    fakeSupabaseAdmin.seed('invoices', [{ id: 'inv-item-2', tenant_id: tenantId, description: 'Honoraires APS', amount: 500, zoho_invoice_id: null }]);

    let itemCreateCalled = false;
    let pushedLineItems: any = null;
    vi.spyOn(axios, 'post').mockImplementation(async (url: string, body: any) => {
      if (url.includes('/oauth/v2/token')) return { data: { access_token: 'tok', expires_in: 3600 } } as any;
      if (url.endsWith('/contacts')) return { data: { contact: { contact_id: 'cust-1' } } } as any;
      if (url.endsWith('/items')) { itemCreateCalled = true; return { data: { item: { item_id: 'should-not-be-used' } } } as any; }
      if (url.endsWith('/invoices')) { pushedLineItems = body.line_items; return { data: { invoice: { invoice_id: 'zoho-new-2' } } } as any; }
      return { data: {} } as any;
    });
    vi.spyOn(axios, 'get').mockImplementation(async (url: string) => {
      if (url.endsWith('/settings/taxes')) return TAXES_ZOHO as any;
      if (url.endsWith('/contacts')) return { data: { contacts: [] } } as any;
      if (url.endsWith('/items')) return { data: { items: [{ item_id: 'item-existing', name: 'Honoraires APS' }] } } as any;
      if (url.endsWith('/invoices')) return { data: { invoices: [] } } as any;
      return { data: {} } as any;
    });

    const res = await request(app).post('/api/zoho/sync').set(authHeader(token));
    expect(res.body.pushed).toBe(1);
    expect(itemCreateCalled).toBe(false);
    expect(pushedLineItems[0].item_id).toBe('item-existing');
  });

  it('pousse la facture même si l\'API Items échoue — l\'article est un ajout, pas une condition à la facturation', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    fakeSupabaseAdmin.seed('settings', [{ tenant_id: tenantId, zoho_refresh_token: 'rt', zoho_client_id: 'cid', zoho_client_secret: 'sec', zoho_org_id: 'org' }]);
    fakeSupabaseAdmin.seed('invoices', [{ id: 'inv-item-3', tenant_id: tenantId, description: 'Honoraires', amount: 200, zoho_invoice_id: null }]);

    let pushedLineItems: any = null;
    vi.spyOn(axios, 'post').mockImplementation(async (url: string, body: any) => {
      if (url.includes('/oauth/v2/token')) return { data: { access_token: 'tok', expires_in: 3600 } } as any;
      if (url.endsWith('/contacts')) return { data: { contact: { contact_id: 'cust-1' } } } as any;
      if (url.endsWith('/items')) throw new Error('Zoho Items indisponible');
      if (url.endsWith('/invoices')) { pushedLineItems = body.line_items; return { data: { invoice: { invoice_id: 'zoho-new-3' } } } as any; }
      return { data: {} } as any;
    });
    vi.spyOn(axios, 'get').mockImplementation(async (url: string) => {
      if (url.endsWith('/settings/taxes')) return TAXES_ZOHO as any;
      if (url.endsWith('/contacts')) return { data: { contacts: [] } } as any;
      if (url.endsWith('/items')) throw new Error('Zoho Items indisponible');
      if (url.endsWith('/invoices')) return { data: { invoices: [] } } as any;
      return { data: {} } as any;
    });

    const res = await request(app).post('/api/zoho/sync').set(authHeader(token));
    expect(res.body.pushed).toBe(1);
    expect(pushedLineItems[0].item_id).toBeUndefined();
  });

  it('pages through every Zoho invoice instead of stopping at the first page', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    fakeSupabaseAdmin.seed('settings', [{ tenant_id: tenantId, zoho_refresh_token: 'rt', zoho_client_id: 'cid', zoho_client_secret: 'sec', zoho_org_id: 'org' }]);
    fakeSupabaseAdmin.seed('invoices', [
      { id: 'inv-p1', tenant_id: tenantId, zoho_invoice_id: 'z-page1', status: 'Draft' },
      { id: 'inv-p2', tenant_id: tenantId, zoho_invoice_id: 'z-page2', status: 'Draft' },
    ]);

    vi.spyOn(axios, 'post').mockResolvedValue({ data: { access_token: 'tok', expires_in: 3600 } } as any);
    vi.spyOn(axios, 'get').mockImplementation(async (url: string, config: any) => {
      if (url.endsWith('/settings/taxes')) return TAXES_ZOHO as any;
      if (!url.endsWith('/invoices')) return { data: {} } as any;
      return config.params.page === 1
        ? { data: { invoices: [{ invoice_id: 'z-page1', status: 'sent' }], page_context: { has_more_page: true } } } as any
        : { data: { invoices: [{ invoice_id: 'z-page2', status: 'overdue' }], page_context: { has_more_page: false } } } as any;
    });

    const res = await request(app).post('/api/zoho/sync').set(authHeader(token));
    expect(res.body.pulled).toBe(2);
    expect(fakeSupabaseAdmin.getTable('invoices').find(i => i.id === 'inv-p1')?.status).toBe('Sent');
    expect(fakeSupabaseAdmin.getTable('invoices').find(i => i.id === 'inv-p2')?.status).toBe('Overdue');
  });

  // supabase/migrate_invoice_zoho_deleted.sql — a local invoice never
  // hard-deletes in mirror of Zoho (the legal numbering sequence must not
  // gap), it's only flagged for a human to review.
  it('flags a local invoice whose Zoho counterpart has disappeared, without deleting it', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    fakeSupabaseAdmin.seed('settings', [{ tenant_id: tenantId, zoho_refresh_token: 'rt', zoho_client_id: 'cid', zoho_client_secret: 'sec', zoho_org_id: 'org' }]);
    fakeSupabaseAdmin.seed('invoices', [
      { id: 'inv-gone', tenant_id: tenantId, zoho_invoice_id: 'z-gone', status: 'Sent', invoice_number: 'ZOHO-1' },
      { id: 'inv-still-there', tenant_id: tenantId, zoho_invoice_id: 'z-here', status: 'Sent', invoice_number: 'ZOHO-2' },
    ]);

    vi.spyOn(axios, 'post').mockResolvedValue({ data: { access_token: 'tok', expires_in: 3600 } } as any);
    vi.spyOn(axios, 'get').mockImplementation(async (url: string) => {
      if (url.endsWith('/settings/taxes')) return TAXES_ZOHO as any;
      if (!url.endsWith('/invoices')) return { data: {} } as any;
      // Only z-here comes back — z-gone was deleted in Zoho — and this is the
      // full, un-truncated list (has_more_page: false).
      return { data: { invoices: [{ invoice_id: 'z-here', status: 'sent' }], page_context: { has_more_page: false } } } as any;
    });

    const res = await request(app).post('/api/zoho/sync').set(authHeader(token));
    expect(res.body.deletedUpstream).toBe(1);
    const gone = fakeSupabaseAdmin.getTable('invoices').find(i => i.id === 'inv-gone');
    expect(gone).toBeDefined();
    expect(gone?.accounting_deleted_at).toBeTruthy();
    const stillThere = fakeSupabaseAdmin.getTable('invoices').find(i => i.id === 'inv-still-there');
    expect(stillThere?.accounting_deleted_at).toBeFalsy();
  });

  // contact_name_contains matched substrings, so an invoice for "Dupont" bound
  // itself to the existing, unrelated "Dupont-Martin".
  it('binds an invoice only to an exactly-matching Zoho contact', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    fakeSupabaseAdmin.seed('settings', [{ tenant_id: tenantId, zoho_refresh_token: 'rt', zoho_client_id: 'cid', zoho_client_secret: 'sec', zoho_org_id: 'org' }]);
    fakeSupabaseAdmin.seed('invoices', [{ id: 'inv-x', tenant_id: tenantId, description: 'Dupont', amount: 100, zoho_invoice_id: null }]);

    let createdContact = false;
    vi.spyOn(axios, 'post').mockImplementation(async (url: string, body: any) => {
      if (url.includes('/oauth/v2/token')) return { data: { access_token: 'tok', expires_in: 3600 } } as any;
      if (url.endsWith('/contacts')) {
        createdContact = true;
        expect(body.contact_name).toBe('Dupont');
        return { data: { contact: { contact_id: 'cust-new' } } } as any;
      }
      if (url.endsWith('/invoices')) {
        expect(body.customer_id).toBe('cust-new');
        return { data: { invoice: { invoice_id: 'zoho-x' } } } as any;
      }
      return { data: {} } as any;
    });
    vi.spyOn(axios, 'get').mockImplementation(async (url: string) => {
      if (url.endsWith('/settings/taxes')) return TAXES_ZOHO as any;
      // Zoho answers the near-miss; it must not be adopted.
      if (url.endsWith('/contacts')) return { data: { contacts: [{ contact_id: 'cust-wrong', contact_name: 'Dupont-Martin' }] } } as any;
      return { data: { invoices: [] } } as any;
    });

    const res = await request(app).post('/api/zoho/sync').set(authHeader(token));
    expect(res.body.pushed).toBe(1);
    expect(createdContact).toBe(true);
  });

  // Swallowing the contact search error created a duplicate Zoho contact every
  // time Zoho hiccuped; the invoice should fail instead.
  it('does not create a duplicate contact when the contact lookup fails', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    fakeSupabaseAdmin.seed('settings', [{ tenant_id: tenantId, zoho_refresh_token: 'rt', zoho_client_id: 'cid', zoho_client_secret: 'sec', zoho_org_id: 'org' }]);
    fakeSupabaseAdmin.seed('invoices', [{ id: 'inv-y', tenant_id: tenantId, description: 'Client Y', amount: 100, zoho_invoice_id: null }]);

    let createdContact = false;
    vi.spyOn(axios, 'post').mockImplementation(async (url: string) => {
      if (url.includes('/oauth/v2/token')) return { data: { access_token: 'tok', expires_in: 3600 } } as any;
      if (url.endsWith('/contacts')) { createdContact = true; return { data: { contact: { contact_id: 'dup' } } } as any; }
      return { data: {} } as any;
    });
    vi.spyOn(axios, 'get').mockImplementation(async (url: string) => {
      if (url.endsWith('/settings/taxes')) return TAXES_ZOHO as any;
      if (url.endsWith('/contacts')) throw new Error('Zoho unavailable');
      return { data: { invoices: [] } } as any;
    });

    const res = await request(app).post('/api/zoho/sync').set(authHeader(token));
    expect(res.status).toBe(200);
    expect(res.body.pushed).toBe(0);
    expect(createdContact).toBe(false);
    expect(res.body.errors[0]).toContain('inv-y');
    expect(fakeSupabaseAdmin.getTable('invoices').find(i => i.id === 'inv-y')?.zoho_invoice_id).toBeNull();
  });

  // Zoho's limiter only reopens on a timer, so continuing would spend the rest
  // of the request on calls that are all going to be refused.
  it('stops on a Zoho rate limit and reports what is left', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    fakeSupabaseAdmin.seed('settings', [{ tenant_id: tenantId, zoho_refresh_token: 'rt', zoho_client_id: 'cid', zoho_client_secret: 'sec', zoho_org_id: 'org' }]);
    fakeSupabaseAdmin.seed('invoices', [
      { id: 'inv-a', tenant_id: tenantId, description: 'A', amount: 1, zoho_invoice_id: null },
      { id: 'inv-b', tenant_id: tenantId, description: 'B', amount: 2, zoho_invoice_id: null },
      { id: 'inv-c', tenant_id: tenantId, description: 'C', amount: 3, zoho_invoice_id: null },
    ]);

    let invoiceCalls = 0;
    vi.spyOn(axios, 'post').mockImplementation(async (url: string) => {
      if (url.includes('/oauth/v2/token')) return { data: { access_token: 'tok', expires_in: 3600 } } as any;
      if (url.endsWith('/contacts')) return { data: { contact: { contact_id: 'c' } } } as any;
      if (url.endsWith('/invoices')) {
        invoiceCalls++;
        if (invoiceCalls === 1) return { data: { invoice: { invoice_id: 'zoho-a' } } } as any;
        throw Object.assign(new Error('Too many requests'), { response: { status: 429, data: {} } });
      }
      return { data: {} } as any;
    });
    vi.spyOn(axios, 'get').mockImplementation(async (url: string) => {
      if (url.endsWith('/settings/taxes')) return TAXES_ZOHO as any;
      if (url.endsWith('/contacts')) return { data: { contacts: [] } } as any;
      return { data: { invoices: [] } } as any;
    });

    const res = await request(app).post('/api/zoho/sync').set(authHeader(token));
    expect(res.body.pushed).toBe(1);
    // Stopped after the refusal rather than trying the third invoice.
    expect(invoiceCalls).toBe(2);
    expect(res.body.remaining).toBe(2);
    expect(res.body.errors.join(' ')).toContain('Limite de requêtes Zoho');
  });

  // A Zoho invoice with no local counterpart used to be silently skipped
  // (`if (!local) continue`), so nothing already sitting in Zoho at connection
  // time ever appeared in ArchiOffice — only invoices this app had itself
  // pushed and then re-pulled ever came back with a status. This is the bug
  // the user actually hit: "la synchronisation n'a pas importé les factures
  // déjà présentes sur zoho".
  it('imports a Zoho invoice that has no local counterpart', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    fakeSupabaseAdmin.seed('settings', [{ tenant_id: tenantId, zoho_refresh_token: 'rt', zoho_client_id: 'cid', zoho_client_secret: 'sec', zoho_org_id: 'org' }]);

    vi.spyOn(axios, 'post').mockResolvedValue({ data: { access_token: 'tok', expires_in: 3600 } } as any);
    vi.spyOn(axios, 'get').mockImplementation(async (url: string) => {
      if (url.endsWith('/settings/taxes')) return TAXES_ZOHO as any;
      if (url.endsWith('/invoices')) {
        return {
          data: {
            invoices: [{
              invoice_id: 'zoho-preexisting',
              invoice_number: 'INV-000042',
              customer_name: 'Client Historique',
              status: 'sent',
              date: '2026-01-15',
              due_date: '2026-02-15',
              total: 1200,
              sub_total: 1000,
              tax_total: 200,
            }],
          },
        } as any;
      }
      return { data: {} } as any;
    });

    const res = await request(app).post('/api/zoho/sync').set(authHeader(token));
    expect(res.status).toBe(200);
    expect(res.body.pulled).toBe(1);

    const imported = fakeSupabaseAdmin.getTable('invoices').find(i => i.zoho_invoice_id === 'zoho-preexisting');
    expect(imported).toBeTruthy();
    expect(imported?.tenant_id).toBe(tenantId);
    expect(imported?.invoice_number).toBe('INV-000042');
    expect(imported?.status).toBe('Sent');
    expect(imported?.amount).toBe(1000);
    expect(imported?.tax_amount).toBe(200);
    expect(imported?.total_amount).toBe(1200);
  });

  // The push and pull queries both name zoho_invoice_id; in production this
  // column was missing from the `invoices` table entirely (declared in
  // supabase/schema.sql but never migrated onto already-provisioned
  // databases — see supabase/migrate_add_invoices_zoho_invoice_id.sql), so
  // PostgREST answered every one of these queries with a 400. Both routes
  // destructured only `{ data }`, discarding `error`, so a completely broken
  // sync reported "0 envoyées, 0 importées" as if it had succeeded. This
  // reproduces that failure mode against the fake table and asserts it now
  // surfaces instead of being swallowed.
  it('surfaces a broken invoices query instead of reporting success', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    fakeSupabaseAdmin.seed('settings', [{ tenant_id: tenantId, zoho_refresh_token: 'rt', zoho_client_id: 'cid', zoho_client_secret: 'sec', zoho_org_id: 'org' }]);
    fakeSupabaseAdmin.breakTable('invoices');

    vi.spyOn(axios, 'post').mockResolvedValue({ data: { access_token: 'tok', expires_in: 3600 } } as any);
    vi.spyOn(axios, 'get').mockResolvedValue({ data: { invoices: [] } } as any);

    const res = await request(app).post('/api/zoho/sync').set(authHeader(token));
    expect(res.status).toBe(500);
    expect(res.body.error).toContain('factures locales');
  });
});

describe('Zoho Books', () => {
  const originalFetch = global.fetch;
  // See the matching note in the 'Zoho Invoice' describe block above.
  afterEach(() => { global.fetch = originalFetch; fakeSupabaseAdmin.unbreakTable('invoices'); });

  it('reports connected/has_credentials from settings (books org id or shared org id)', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    fakeSupabaseAdmin.seed('settings', [{ tenant_id: tenantId, zoho_client_id: 'cid', zoho_client_secret: 'sec', zoho_books_org_id: 'books-org', zoho_books_refresh_token: 'rt' }]);

    const res = await request(app).get('/api/zoho-books/status').set(authHeader(token));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ connected: true, has_credentials: true });
  });

  it('requires being connected before syncing', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    fakeSupabaseAdmin.seed('settings', [{ tenant_id: tenantId }]);

    const res = await request(app).post('/api/zoho-books/sync').set(authHeader(token));
    expect(res.status).toBe(400);
  });

  it('returns the consent URL with a one-time state nonce, then completes the callback with no auth header', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    fakeSupabaseAdmin.seed('settings', [{ tenant_id: tenantId, zoho_client_id: 'cid', zoho_data_center: 'com' }]);

    const authRes = await request(app).get('/api/zoho-books/auth').set(authHeader(token));
    expect(authRes.status).toBe(200);
    const state = new URL(authRes.body.url).searchParams.get('state');
    expect(state).toBeTruthy();
    expect(state).not.toBe(tenantId);

    global.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ refresh_token: 'books-refresh-token' }) })) as any;

    const res = await request(app).get('/api/zoho-books/callback').query({ code: 'abc', state: state! });
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe('/settings?zoho_books_connected=1');
    expect(decryptSecretMaybe(fakeSupabaseAdmin.getTable('settings').find(s => s.tenant_id === tenantId)?.zoho_books_refresh_token)).toBe('books-refresh-token');
  });

  it('rejects a Zoho Books callback with an unknown state', async () => {
    const res = await request(app).get('/api/zoho-books/callback').query({ code: 'abc', state: 'not-a-real-nonce' });
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe('/settings?zoho_books_error=expired_state');
  });

  // Books redirects to its own path. Advertising Zoho Invoice's URL (what the
  // Paramètres page used to show) sends the admin to register the wrong
  // "Authorized Redirect URI", and Zoho then refuses the consent request.
  it('advertises a callback URL distinct from Zoho Invoice\'s', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');

    const books = await request(app).get('/api/zoho-books/callback-url').set(authHeader(token));
    const invoice = await request(app).get('/api/zoho/callback-url').set(authHeader(token));

    expect(books.status).toBe(200);
    expect(books.body.url).toMatch(/\/api\/zoho-books\/callback$/);
    expect(books.body.url).not.toBe(invoice.body.url);
  });

  // The two integrations request different scopes, so their refresh tokens are
  // not interchangeable. They used to share one column, which meant connecting
  // either one silently broke the other.
  it('keeps its refresh token separate from Zoho Invoice\'s', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    fakeSupabaseAdmin.seed('settings', [{ tenant_id: tenantId, zoho_client_id: 'cid', zoho_client_secret: 'sec', zoho_org_id: 'org', zoho_refresh_token: 'invoice-rt' }]);

    // Zoho Invoice connected, Zoho Books not — Books must not claim otherwise.
    const before = await request(app).get('/api/zoho-books/status').set(authHeader(token));
    expect(before.body.connected).toBe(false);

    const authRes = await request(app).get('/api/zoho-books/auth').set(authHeader(token));
    const state = new URL(authRes.body.url).searchParams.get('state');
    global.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ refresh_token: 'books-rt' }) })) as any;
    await request(app).get('/api/zoho-books/callback').query({ code: 'abc', state: state! });

    const settings = fakeSupabaseAdmin.getTable('settings').find(s => s.tenant_id === tenantId);
    // Stored encrypted at rest (server/secretsCrypto.ts) since the 2026-08
    // compliance pass — decrypt before comparing.
    expect(decryptSecretMaybe(settings?.zoho_books_refresh_token)).toBe('books-rt');
    expect(settings?.zoho_refresh_token).toBe('invoice-rt');

    // ...and disconnecting Books leaves Zoho Invoice connected.
    await request(app).delete('/api/zoho-books/disconnect').set(authHeader(token));
    const after = fakeSupabaseAdmin.getTable('settings').find(s => s.tenant_id === tenantId);
    expect(after?.zoho_books_refresh_token).toBeNull();
    expect(after?.zoho_refresh_token).toBe('invoice-rt');
  });

  // Zoho answers 200 with an { error } body rather than an HTTP error status,
  // so the old `!refresh_token` check turned every distinct cause into the same
  // unactionable "zoho_books_error=1".
  it('forwards Zoho\'s error code when the token exchange is refused', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    fakeSupabaseAdmin.seed('settings', [{ tenant_id: tenantId, zoho_client_id: 'cid', zoho_client_secret: 'sec' }]);

    const authRes = await request(app).get('/api/zoho-books/auth').set(authHeader(token));
    const state = new URL(authRes.body.url).searchParams.get('state');
    global.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ error: 'invalid_client' }) })) as any;

    const res = await request(app).get('/api/zoho-books/callback').query({ code: 'abc', state: state! });
    expect(res.headers.location).toBe('/settings?zoho_books_error=invalid_client');
    expect(fakeSupabaseAdmin.getTable('settings').find(s => s.tenant_id === tenantId)?.zoho_books_refresh_token).toBeUndefined();
  });

  // An upstream message must not be able to inject arbitrary text into the URL
  // the browser is redirected to.
  it('degrades an unrecognised error shape to a generic code', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    fakeSupabaseAdmin.seed('settings', [{ tenant_id: tenantId, zoho_client_id: 'cid', zoho_client_secret: 'sec' }]);

    const authRes = await request(app).get('/api/zoho-books/auth').set(authHeader(token));
    const state = new URL(authRes.body.url).searchParams.get('state');
    global.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ error: 'boom&injected=1 <script>' }) })) as any;

    const res = await request(app).get('/api/zoho-books/callback').query({ code: 'abc', state: state! });
    expect(res.headers.location).toBe('/settings?zoho_books_error=1');
  });

  it('disconnects, clearing the refresh token', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    fakeSupabaseAdmin.seed('settings', [{ tenant_id: tenantId, zoho_books_refresh_token: 'rt' }]);

    const res = await request(app).delete('/api/zoho-books/disconnect').set(authHeader(token));
    expect(res.status).toBe(200);
    expect(fakeSupabaseAdmin.getTable('settings').find(s => s.tenant_id === tenantId)?.zoho_books_refresh_token).toBeNull();
  });

  it('pushes an unsynced invoice and pulls a status update, tenant-scoped', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    fakeSupabaseAdmin.seed('settings', [{ tenant_id: tenantId, zoho_books_refresh_token: 'rt', zoho_client_id: 'cid', zoho_client_secret: 'sec', zoho_books_org_id: 'org' }]);
    fakeSupabaseAdmin.seed('invoices', [
      { id: 'inv-new-b', tenant_id: tenantId, invoice_number: 'FAC-001', issue_date: '2026-03-04T00:00:00Z', amount: 3000, zoho_invoice_id: null },
      { id: 'inv-synced-b', tenant_id: tenantId, zoho_invoice_id: 'zoho-b-existing', status: 'Draft' },
    ]);

    let pushBody: any = null;
    global.fetch = vi.fn(async (url: any, init: any) => {
      if (String(url).includes('/settings/taxes')) return { ok: true, json: async () => TAXES_ZOHO.data } as any;
      const u = String(url);
      if (u.includes('/oauth/v2/token')) return { ok: true, json: async () => ({ access_token: 'tok', expires_in: 3600 }) } as any;
      // The push now resolves a real Zoho Books contact (customer_id) before
      // creating the invoice, instead of a bare customer_name — see
      // getOrCreateZohoBooksCustomer in server/routes/zohoBooks.ts.
      if (u.includes('/contacts')) return { ok: true, json: async () => ({ contact: { contact_id: 'cust-b-1' } }) } as any;
      if (u.includes('status=all')) return { ok: true, json: async () => ({ invoices: [{ invoice_id: 'zoho-b-existing', status: 'paid' }] }) } as any;
      if (u.includes('/invoices')) {
        pushBody = JSON.parse(init.body);
        return { ok: true, json: async () => ({ invoice: { invoice_id: 'zoho-b-new' } }) } as any;
      }
      return { ok: true, json: async () => ({}) } as any;
    }) as any;

    const res = await request(app).post('/api/zoho-books/sync').set(authHeader(token));
    expect(res.status).toBe(200);
    expect(res.body.pushed).toBe(1);
    expect(res.body.pulled).toBe(1);
    expect(fakeSupabaseAdmin.getTable('invoices').find(i => i.id === 'inv-new-b')?.zoho_invoice_id).toBe('zoho-b-new');
    // Capitalized: 'paid' (what this used to write) is not one of the values
    // invoices.status is allowed to hold, so the app couldn't render it.
    expect(fakeSupabaseAdmin.getTable('invoices').find(i => i.id === 'inv-synced-b')?.status).toBe('Paid');
    // The push payload reads the real columns — it used to read client_name /
    // number / date, none of which exist, so every invoice went across as
    // "Client" with its UUID for a number and today's date.
    expect(pushBody.invoice_number).toBe('FAC-001');
    expect(pushBody.date).toBe('2026-03-04');
    expect(pushBody.line_items[0].rate).toBe(3000);
  });

  // Même mécanique côté Books — voir getOrCreateZohoBooksItem/
  // buildZohoBooksLineItemsWithArticles dans server/routes/zohoBooks.ts.
  it('inscrit la ligne facturée dans les articles Zoho Books, recherchés par nom exact avant création', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    fakeSupabaseAdmin.seed('settings', [{ tenant_id: tenantId, zoho_books_refresh_token: 'rt', zoho_client_id: 'cid', zoho_client_secret: 'sec', zoho_books_org_id: 'org' }]);
    fakeSupabaseAdmin.seed('invoices', [{ id: 'inv-item-b', tenant_id: tenantId, description: 'Honoraires ESQ', amount: 1000, zoho_invoice_id: null }]);

    let itemCreated = false;
    let pushedLineItems: any = null;
    global.fetch = vi.fn(async (url: any, init: any) => {
      if (String(url).includes('/settings/taxes')) return { ok: true, json: async () => TAXES_ZOHO.data } as any;
      const u = String(url);
      if (u.includes('/oauth/v2/token')) return { ok: true, json: async () => ({ access_token: 'tok', expires_in: 3600 }) } as any;
      if (u.includes('/contacts')) return { ok: true, json: async () => ({ contact: { contact_id: 'cust-b-1' } }) } as any;
      if (init?.method === 'POST' && u.includes('/items')) { itemCreated = true; return { ok: true, json: async () => ({ item: { item_id: 'item-b-new' } }) } as any; }
      if (u.includes('/items')) return { ok: true, json: async () => ({ items: [] }) } as any;
      if (u.includes('status=all')) return { ok: true, json: async () => ({ invoices: [] }) } as any;
      if (u.includes('/invoices')) { pushedLineItems = JSON.parse(init.body).line_items; return { ok: true, json: async () => ({ invoice: { invoice_id: 'zoho-b-new' } }) } as any; }
      return { ok: true, json: async () => ({}) } as any;
    }) as any;

    const res = await request(app).post('/api/zoho-books/sync').set(authHeader(token));
    expect(res.body.pushed).toBe(1);
    expect(itemCreated).toBe(true);
    expect(pushedLineItems[0].item_id).toBe('item-b-new');
  });

  it('réutilise un article Zoho Books déjà existant au lieu d\'en créer un doublon', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    fakeSupabaseAdmin.seed('settings', [{ tenant_id: tenantId, zoho_books_refresh_token: 'rt', zoho_client_id: 'cid', zoho_client_secret: 'sec', zoho_books_org_id: 'org' }]);
    fakeSupabaseAdmin.seed('invoices', [{ id: 'inv-item-b2', tenant_id: tenantId, description: 'Honoraires APS', amount: 500, zoho_invoice_id: null }]);

    let itemCreated = false;
    let pushedLineItems: any = null;
    global.fetch = vi.fn(async (url: any, init: any) => {
      if (String(url).includes('/settings/taxes')) return { ok: true, json: async () => TAXES_ZOHO.data } as any;
      const u = String(url);
      if (u.includes('/oauth/v2/token')) return { ok: true, json: async () => ({ access_token: 'tok', expires_in: 3600 }) } as any;
      if (u.includes('/contacts')) return { ok: true, json: async () => ({ contact: { contact_id: 'cust-b-1' } }) } as any;
      if (init?.method === 'POST' && u.includes('/items')) { itemCreated = true; return { ok: true, json: async () => ({ item: { item_id: 'should-not-be-used' } }) } as any; }
      if (u.includes('/items')) return { ok: true, json: async () => ({ items: [{ item_id: 'item-b-existing', name: 'Honoraires APS' }] }) } as any;
      if (u.includes('status=all')) return { ok: true, json: async () => ({ invoices: [] }) } as any;
      if (u.includes('/invoices')) { pushedLineItems = JSON.parse(init.body).line_items; return { ok: true, json: async () => ({ invoice: { invoice_id: 'zoho-b-new-2' } }) } as any; }
      return { ok: true, json: async () => ({}) } as any;
    }) as any;

    const res = await request(app).post('/api/zoho-books/sync').set(authHeader(token));
    expect(res.body.pushed).toBe(1);
    expect(itemCreated).toBe(false);
    expect(pushedLineItems[0].item_id).toBe('item-b-existing');
  });

  it('pages through every Zoho Books invoice instead of stopping at the first page', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    fakeSupabaseAdmin.seed('settings', [{ tenant_id: tenantId, zoho_books_refresh_token: 'rt', zoho_client_id: 'cid', zoho_client_secret: 'sec', zoho_books_org_id: 'org' }]);
    fakeSupabaseAdmin.seed('invoices', [
      { id: 'inv-bp1', tenant_id: tenantId, zoho_invoice_id: 'zb-page1', status: 'Draft' },
      { id: 'inv-bp2', tenant_id: tenantId, zoho_invoice_id: 'zb-page2', status: 'Draft' },
    ]);

    global.fetch = vi.fn(async (url: any) => {
      if (String(url).includes('/settings/taxes')) return { ok: true, json: async () => TAXES_ZOHO.data } as any;
      const u = String(url);
      if (u.includes('/oauth/v2/token')) return { ok: true, json: async () => ({ access_token: 'tok', expires_in: 3600 }) } as any;
      if (u.includes('page=1')) return { ok: true, json: async () => ({ invoices: [{ invoice_id: 'zb-page1', status: 'sent' }], page_context: { has_more_page: true } }) } as any;
      if (u.includes('page=2')) return { ok: true, json: async () => ({ invoices: [{ invoice_id: 'zb-page2', status: 'paid' }], page_context: { has_more_page: false } }) } as any;
      return { ok: true, json: async () => ({}) } as any;
    }) as any;

    const res = await request(app).post('/api/zoho-books/sync').set(authHeader(token));
    expect(res.body.pulled).toBe(2);
    expect(fakeSupabaseAdmin.getTable('invoices').find(i => i.id === 'inv-bp2')?.status).toBe('Paid');
  });

  it('never syncs another tenant\'s invoices', async () => {
    const tenantB = makeTenant();
    fakeSupabaseAdmin.seed('invoices', [{ id: 'inv-victim', tenant_id: tenantB, client_name: 'Victim', amount: 1, zoho_invoice_id: null }]);

    const tenantA = makeTenant();
    const { token } = makeUser(tenantA, 'admin');
    fakeSupabaseAdmin.seed('settings', [{ tenant_id: tenantA, zoho_books_refresh_token: 'rt', zoho_client_id: 'cid', zoho_client_secret: 'sec', zoho_books_org_id: 'org' }]);

    global.fetch = vi.fn(async (url: any) => {
      if (String(url).includes('/settings/taxes')) return { ok: true, json: async () => TAXES_ZOHO.data } as any;
      const u = String(url);
      if (u.includes('/oauth/v2/token')) return { ok: true, json: async () => ({ access_token: 'tok', expires_in: 3600 }) } as any;
      if (u.includes('status=all')) return { ok: true, json: async () => ({ invoices: [] }) } as any;
      return { ok: true, json: async () => ({ invoice: { invoice_id: 'should-not-be-used' } }) } as any;
    }) as any;

    const res = await request(app).post('/api/zoho-books/sync').set(authHeader(token));
    expect(res.status).toBe(200);
    expect(res.body.pushed).toBe(0);
    expect(fakeSupabaseAdmin.getTable('invoices').find(i => i.id === 'inv-victim')?.zoho_invoice_id).toBeNull();
  });

  // Same fix as Zoho Invoice: a Zoho Books invoice with no local counterpart
  // used to be silently skipped, so nothing already sitting in Zoho Books at
  // connection time ever appeared in ArchiOffice.
  it('imports a Zoho Books invoice that has no local counterpart', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    fakeSupabaseAdmin.seed('settings', [{ tenant_id: tenantId, zoho_books_refresh_token: 'rt', zoho_client_id: 'cid', zoho_client_secret: 'sec', zoho_books_org_id: 'org' }]);

    global.fetch = vi.fn(async (url: any) => {
      if (String(url).includes('/settings/taxes')) return { ok: true, json: async () => TAXES_ZOHO.data } as any;
      const u = String(url);
      if (u.includes('/oauth/v2/token')) return { ok: true, json: async () => ({ access_token: 'tok', expires_in: 3600 }) } as any;
      if (u.includes('status=all')) {
        return {
          ok: true,
          json: async () => ({
            invoices: [{
              invoice_id: 'zb-preexisting',
              invoice_number: 'BOOKS-007',
              customer_name: 'Ancien Client Books',
              status: 'draft',
              date: '2026-02-01',
              due_date: '2026-03-01',
              total: 500,
            }],
          }),
        } as any;
      }
      // Le HT et la TVA ne sont que dans le détail.
      if (u.includes('/invoices/zb-preexisting')) return { ok: true, json: async () => ({ invoice: { sub_total: 416.67, tax_total: 83.33, total: 500 } }) } as any;
      return { ok: true, json: async () => ({}) } as any;
    }) as any;

    const res = await request(app).post('/api/zoho-books/sync').set(authHeader(token));
    expect(res.status).toBe(200);
    expect(res.body.pulled).toBe(1);

    const imported = fakeSupabaseAdmin.getTable('invoices').find(i => i.zoho_invoice_id === 'zb-preexisting');
    expect(imported).toBeTruthy();
    expect(imported?.tenant_id).toBe(tenantId);
    expect(imported?.invoice_number).toBe('BOOKS-007');
    expect(imported?.status).toBe('Draft');
    expect(imported).toMatchObject({ amount: 416.67, tax_amount: 83.33, total_amount: 500 });
  });

  // See the matching Zoho Invoice test: PostgREST's real 400 (a missing
  // column, in production) used to be discarded, so a completely broken sync
  // reported success. Reproduced here against the fake table's error-injection
  // hook.
  it('surfaces a broken invoices query instead of reporting success', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    fakeSupabaseAdmin.seed('settings', [{ tenant_id: tenantId, zoho_books_refresh_token: 'rt', zoho_client_id: 'cid', zoho_client_secret: 'sec', zoho_books_org_id: 'org' }]);
    fakeSupabaseAdmin.breakTable('invoices');

    global.fetch = vi.fn(async (url: any) => {
      if (String(url).includes('/settings/taxes')) return { ok: true, json: async () => TAXES_ZOHO.data } as any;
      const u = String(url);
      if (u.includes('/oauth/v2/token')) return { ok: true, json: async () => ({ access_token: 'tok', expires_in: 3600 }) } as any;
      return { ok: true, json: async () => ({ invoices: [] }) } as any;
    }) as any;

    const res = await request(app).post('/api/zoho-books/sync').set(authHeader(token));
    expect(res.status).toBe(200);
    expect(res.body.pushed).toBe(0);
    expect(res.body.errors.join(' ')).toContain('factures locales');
  });
});
