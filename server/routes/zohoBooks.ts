// Phase 7 extraction — moved out of server.ts's "─── Zoho Books
// Integration ───" section. Same profile as zohoInvoice.ts: syncs
// `invoices.status`/`zoho_invoice_id` only, no invoice content
// create/edit/delete, so lower-risk than the still-deferred Invoices CRUD
// domain despite touching the same table. Explicit `.eq('tenant_id', ...)`
// chains kept as-is rather than tenantScopedFrom, matching zohoInvoice.ts.
//
// OAuth flow fix (found while writing this batch's tests): the callback
// route used to call getTenantId(req.user.id) and never set/read a `state`
// param at all — but Zoho's redirect back is a bare browser navigation that
// carries neither our app's JWT nor req.user. It's fixed the same way as
// zohoInvoice.ts: /api/zoho-books/auth now returns { url } as JSON (called
// via authenticated fetch) with a one-time state nonce (server/
// oauthState.ts), and the callback (exempted from auth in server.ts)
// recovers the tenant from that nonce instead.
import type { Express } from 'express';
import { createOAuthState, consumeOAuthState, oauthErrorParam } from '../oauthState';
import { fetchWithTimeout } from '../fetchWithTimeout';
import { encryptSecret, decryptSecretMaybe } from '../secretsCrypto';
import {
  ZOHO_TIMEOUT_MS, ZOHO_MAX_PUSH_PER_RUN, ZOHO_PAGE_SIZE, ZOHO_MAX_PULL_PAGES,
  mapZohoStatus, applyZohoStatusToLocal, zohoDate, zohoLineItems, zohoItemIdentity, localInvoicesByZohoId, isRateLimited,
  zohoInvoiceToLocalRow, flagInvoicesDeletedUpstream, type ZohoAffaireInfo,
} from '../zohoSync';
import { avecMontantsZoho, ecartTtc, lignesAvecTaxeZoho } from '../connectorTotals';
import { synchroniserEncaissementsZoho } from '../encaissements';
import { loadInvoiceClientContact, resolveOrCreateContactFromExternal, type ClientContactInfo } from '../invoiceClientContact';

/**
 * Books equivalent of zohoInvoice.ts's buildZohoContactPayload — same
 * `/contacts` shape on both Zoho products, same "no native SIRET field, so
 * it rides in `notes`" workaround. Kept duplicated rather than shared: the
 * two files already each keep their own token cache and callback URL logic
 * (different OAuth scopes/redirect URIs per product), so a third shared
 * concern here wouldn't remove much and would cost an import both files
 * would need to keep synchronised anyway.
 */
function buildZohoContactPayload(info: ClientContactInfo) {
  const hasAddress = !!(info.address || info.city || info.zip || info.country);
  return {
    contact_name: info.name,
    company_name: info.name,
    contact_type: 'customer',
    email: info.email || undefined,
    phone: info.phone || undefined,
    billing_address: hasAddress ? {
      address: info.address || undefined, city: info.city || undefined,
      zip: info.zip || undefined, country: info.country || undefined,
    } : undefined,
    notes: info.siret ? `SIRET : ${info.siret}` : undefined,
  };
}

/** Match-or-create a Zoho Books contact for the invoice's Maître d'Ouvrage, mirroring getOrCreateZohoCustomer in zohoInvoice.ts. */
async function getOrCreateZohoBooksCustomer(apiBase: string, orgId: string, headers: any, info: ClientContactInfo): Promise<string> {
  const searchRes = await fetchWithTimeout(
    `${apiBase}/contacts?organization_id=${orgId}&contact_name=${encodeURIComponent(info.name)}&per_page=${ZOHO_PAGE_SIZE}`,
    { headers }, ZOHO_TIMEOUT_MS,
  );
  const searchBody = await searchRes.json() as any;
  const match = (searchBody?.contacts || []).find(
    (c: any) => typeof c?.contact_name === 'string' && c.contact_name.trim() === info.name.trim(),
  );
  if (match) return match.contact_id;

  const createRes = await fetchWithTimeout(`${apiBase}/contacts?organization_id=${orgId}`, {
    method: 'POST', headers, body: JSON.stringify(buildZohoContactPayload(info)),
  }, ZOHO_TIMEOUT_MS);
  const createBody = await createRes.json() as any;
  if (!createBody?.contact?.contact_id) throw new Error(createBody?.message || 'Création du contact Zoho Books échouée');
  return createBody.contact.contact_id;
}

/**
 * Books equivalent of zohoInvoice.ts's getOrCreateZohoItem — same Items API
 * shape on both Zoho products (search by exact name before create, so a
 * line reused on the same affaire finds and reuses its article rather than
 * duplicating it), same best-effort contract: a failure here never fails
 * the invoice, the line just goes out free-form as before articles existed.
 */
async function getOrCreateZohoBooksItem(apiBase: string, orgId: string, headers: any, name: string, description: string | undefined, rate: number): Promise<string | undefined> {
  try {
    const searchRes = await fetchWithTimeout(
      `${apiBase}/items?organization_id=${orgId}&name=${encodeURIComponent(name)}&per_page=${ZOHO_PAGE_SIZE}`,
      { headers }, ZOHO_TIMEOUT_MS,
    );
    const searchBody = await searchRes.json() as any;
    const match = (searchBody?.items || []).find(
      (it: any) => typeof it?.name === 'string' && it.name.trim() === name.trim(),
    );
    if (match) return match.item_id;
    const createRes = await fetchWithTimeout(`${apiBase}/items?organization_id=${orgId}`, {
      method: 'POST', headers, body: JSON.stringify({ name, description, rate }),
    }, ZOHO_TIMEOUT_MS);
    const createBody = await createRes.json() as any;
    return createBody?.item?.item_id;
  } catch (err: any) {
    console.error('[getOrCreateZohoBooksItem]', err?.message || err);
    return undefined;
  }
}

/** Taxes du compte Zoho Books ; null si elles n'ont pas pu être lues. */
async function fetchZohoBooksTaxes(apiBase: string, orgId: string, headers: any): Promise<any[] | null> {
  try {
    const resp = await fetchWithTimeout(`${apiBase}/settings/taxes?organization_id=${orgId}`, { headers }, ZOHO_TIMEOUT_MS);
    const body = await resp.json() as any;
    return Array.isArray(body?.taxes) ? body.taxes : null;
  } catch (err: any) {
    console.warn('[zoho-books] taxes non lues :', err?.message);
    return null;
  }
}

/** Books equivalent of zohoInvoice.ts's buildZohoLineItemsWithArticles. */
async function buildZohoBooksLineItemsWithArticles(apiBase: string, orgId: string, headers: any, inv: any, affaire: ZohoAffaireInfo, taxes: any[] | null): Promise<any[]> {
  const lines = lignesAvecTaxeZoho(zohoLineItems(inv, affaire), taxes);
  return Promise.all(lines.map(async (line) => {
    const { name, description } = zohoItemIdentity(line.name, affaire);
    const item_id = await getOrCreateZohoBooksItem(apiBase, orgId, headers, name, description, line.rate);
    return item_id ? { ...line, item_id } : line;
  }));
}

/** Best-effort: a contact that vanished or errors out just falls back to the bare name on the invoice. */
async function fetchZohoBooksContactDetail(apiBase: string, orgId: string, headers: any, contactId: string | undefined): Promise<any | null> {
  if (!contactId) return null;
  try {
    const resp = await fetchWithTimeout(`${apiBase}/contacts/${contactId}?organization_id=${orgId}`, { headers }, ZOHO_TIMEOUT_MS);
    const body = await resp.json() as any;
    return body?.contact || null;
  } catch {
    return null;
  }
}

function zohoBooksContactToClientInfo(contact: any, fallbackName: string): ClientContactInfo {
  const addr = contact?.billing_address || {};
  const notesSiret = typeof contact?.notes === 'string' ? contact.notes.match(/SIRET\s*:\s*(\S+)/i)?.[1] : undefined;
  return {
    name: contact?.contact_name || contact?.company_name || fallbackName,
    email: contact?.email || undefined,
    phone: contact?.phone || contact?.mobile || undefined,
    address: addr.address || undefined,
    city: addr.city || undefined,
    zip: addr.zip || undefined,
    country: addr.country || undefined,
    siret: notesSiret,
  };
}

/** The local contact a pulled Zoho Books invoice's customer resolves to — see the matching helper in zohoInvoice.ts. */
async function resolveZohoBooksCustomerAsLocalContact(
  apiBase: string, orgId: string, headers: any, supabaseAdmin: any, tenantId: string,
  customerId: string | undefined, customerName: string | undefined,
): Promise<string | null> {
  if (!customerId && !customerName) return null;
  const detail = await fetchZohoBooksContactDetail(apiBase, orgId, headers, customerId);
  const info = zohoBooksContactToClientInfo(detail, customerName || '');
  return resolveOrCreateContactFromExternal(supabaseAdmin, tenantId, info);
}

export interface RouteDeps {
  supabaseAdmin: any;
  getTenantId: (userId: string) => Promise<string>;
  requireTenantAdmin: (userId: string) => Promise<string>;
  getUserName: (tenantId: string, userId: string, email?: string) => Promise<string>;
  logActivity: (tenantId: string, userId: string, userName: string, action: string, target: string, targetId: string, targetType: string, category: string) => void;
}

/**
 * Annule (« void ») une facture dans Zoho Books : pendant Books de
 * voidZohoInvoice (server/routes/zohoInvoice.ts). Une facture déjà annulée
 * chez Zoho n'est pas une erreur.
 */
export async function voidZohoBooksInvoice(supabaseAdmin: any, tenantId: string, zohoInvoiceId: string, reason?: string | null): Promise<void> {
  const { data: settings } = await supabaseAdmin.from('settings').select('*').eq('tenant_id', tenantId).single();
  const s = settings as any;
  if (!s?.zoho_books_refresh_token) throw new Error('Zoho Books non connecté');
  const dc = s.zoho_data_center || 'com';
  const orgId = s.zoho_books_org_id || s.zoho_org_id;
  const params = new URLSearchParams({
    refresh_token: decryptSecretMaybe(s.zoho_books_refresh_token),
    client_id: s.zoho_client_id,
    client_secret: s.zoho_client_secret,
    grant_type: 'refresh_token',
  });
  const tokenRes = await fetchWithTimeout(`https://accounts.zoho.${dc}/oauth/v2/token`, { method: 'POST', body: params }, ZOHO_TIMEOUT_MS);
  const tokenBody = await tokenRes.json() as any;
  if (!tokenBody?.access_token) throw new Error(`Échec du rafraîchissement du jeton Zoho Books${tokenBody?.error ? ` (${tokenBody.error})` : ''}`);
  const apiBase = `https://books.zoho.${dc}/api/v3`;
  const headers = { Authorization: `Zoho-oauthtoken ${tokenBody.access_token}`, 'Content-Type': 'application/json' };
  const id = encodeURIComponent(zohoInvoiceId);
  const resp = await fetchWithTimeout(`${apiBase}/invoices/${id}/status/void?organization_id=${orgId}`, {
    method: 'POST', headers, body: JSON.stringify(reason ? { reason } : {}),
  }, ZOHO_TIMEOUT_MS);
  const body = await resp.json().catch(() => null) as any;
  if (resp.ok && (body?.code === 0 || body?.code === undefined)) return;
  const current = await fetchWithTimeout(`${apiBase}/invoices/${id}?organization_id=${orgId}`, { headers }, ZOHO_TIMEOUT_MS)
    .then(r => r.json()).catch(() => null) as any;
  if (String(current?.invoice?.status || '').toLowerCase() === 'void') return;
  throw new Error(body?.message || `Annulation Zoho Books échouée (HTTP ${resp.status})`);
}

/**
 * Books equivalent of pushInvoiceToZohoInvoice (server/routes/zohoInvoice.ts)
 * — same idempotency mechanics (search by `reference_number` before create),
 * same no-cache rationale (one call per invoice creation, not per sync run).
 */
export async function pushInvoiceToZohoBooks(
  supabaseAdmin: any,
  tenantId: string,
  inv: any,
  idempotencyKey: string,
): Promise<{ external_id: string; invoice_number: string; status: string; warning?: string | null }> {
  const { data: settings } = await supabaseAdmin.from('settings').select('*').eq('tenant_id', tenantId).single();
  const s = settings as any;
  if (!s?.zoho_books_refresh_token) throw new Error('Zoho Books non connecté');

  const dc = s.zoho_data_center || 'com';
  const orgId = s.zoho_books_org_id || s.zoho_org_id;
  const params = new URLSearchParams({
    refresh_token: decryptSecretMaybe(s.zoho_books_refresh_token),
    client_id: s.zoho_client_id,
    client_secret: s.zoho_client_secret,
    grant_type: 'refresh_token',
  });
  const tokenRes = await fetchWithTimeout(`https://accounts.zoho.${dc}/oauth/v2/token`, { method: 'POST', body: params }, ZOHO_TIMEOUT_MS);
  const tokenBody = await tokenRes.json() as any;
  if (!tokenBody?.access_token) throw new Error(`Échec du rafraîchissement du jeton Zoho Books${tokenBody?.error ? ` (${tokenBody.error})` : ''}`);

  const apiBase = `https://books.zoho.${dc}/api/v3`;
  const headers = { Authorization: `Zoho-oauthtoken ${tokenBody.access_token}`, 'Content-Type': 'application/json' };

  const existingRes = await fetchWithTimeout(
    `${apiBase}/invoices?organization_id=${orgId}&reference_number=${encodeURIComponent(idempotencyKey)}&per_page=1`,
    { headers }, ZOHO_TIMEOUT_MS,
  );
  const existingBody = await existingRes.json() as any;
  const already = (existingBody?.invoices || [])[0];
  if (already) {
    return { external_id: already.invoice_id, invoice_number: already.invoice_number, status: mapZohoStatus(already.status) || 'Draft' };
  }

  // The invoice's Maître d'Ouvrage — same resolution as pushInvoiceToZohoInvoice:
  // invoices.client_id, falling back to its project's client, then to a bare
  // name only when neither exists (an invoice predating client_id, or a
  // general one with no contact chosen).
  const clientInfo = await loadInvoiceClientContact(supabaseAdmin, tenantId, inv);
  const customerName = clientInfo?.name || inv.project_name || inv.description || 'Client';
  const customerId = await getOrCreateZohoBooksCustomer(apiBase, orgId, headers, clientInfo || { name: customerName });

  const affaire: ZohoAffaireInfo = { projectCode: inv.project_code, projectName: inv.project_name, projectAddress: inv.project_address };
  const payload = {
    customer_id: customerId,
    reference_number: idempotencyKey,
    date: zohoDate(inv.issue_date) || new Date().toISOString().split('T')[0],
    due_date: zohoDate(inv.due_date),
    line_items: await buildZohoBooksLineItemsWithArticles(apiBase, orgId, headers, inv, affaire, await fetchZohoBooksTaxes(apiBase, orgId, headers)),
    notes: inv.description || undefined,
  };
  const resp = await fetchWithTimeout(`${apiBase}/invoices?organization_id=${orgId}`, {
    method: 'POST', headers, body: JSON.stringify(payload),
  }, ZOHO_TIMEOUT_MS);
  const respData = await resp.json() as any;
  const created = respData?.invoice;
  if (!created?.invoice_id) throw new Error(respData?.message || 'Création Zoho Books échouée');
  return { external_id: created.invoice_id, invoice_number: created.invoice_number, status: mapZohoStatus(created.status) || 'Draft', warning: ecartTtc(inv, created.total, 'Zoho Books') };
}

export function registerZohoBooksRoutes(app: Express, { supabaseAdmin, getTenantId, getUserName, logActivity, requireTenantAdmin }: RouteDeps) {
  // Keyed by tenantId — see the matching comment in zohoInvoice.ts. An
  // unkeyed single value here let one tenant's cached Zoho token leak to
  // whichever other tenant synced next within the ~1h expiry window.
  const zohoBooksAccessTokenCache = new Map<string, { token: string; expiresAt: number }>();

  async function getZohoBooksAccessToken(tenantId: string, settings: any): Promise<string> {
    const now = Date.now();
    const cached = zohoBooksAccessTokenCache.get(tenantId);
    if (cached && cached.expiresAt > now + 60000) {
      return cached.token;
    }
    const dc = settings.zoho_data_center || 'com';
    const params = new URLSearchParams({
      // Books' own token, never zoho_refresh_token — see the note on
      // /api/zoho-books/callback below.
      refresh_token: decryptSecretMaybe(settings.zoho_books_refresh_token),
      client_id: settings.zoho_client_id,
      client_secret: settings.zoho_client_secret,
      grant_type: 'refresh_token',
    });
    const tokenRes = await fetchWithTimeout(`https://accounts.zoho.${dc}/oauth/v2/token`, { method: 'POST', body: params }, ZOHO_TIMEOUT_MS);
    const body = await tokenRes.json() as any;
    if (!body?.access_token) {
      // Zoho answers 200 with an { error } body for a dead/invalid refresh
      // token, so the status code alone tells us nothing — surface the reason
      // instead of a bare "failed", which is unactionable for the admin.
      throw new Error(`Échec du rafraîchissement du jeton Zoho Books${body?.error ? ` (${body.error})` : ''}`);
    }
    zohoBooksAccessTokenCache.set(tenantId, { token: body.access_token, expiresAt: now + (body.expires_in || 3600) * 1000 });
    return body.access_token;
  }

  // Books redirects to its OWN path, not Zoho Invoice's /api/zoho/callback:
  // both URIs have to be registered in the Zoho API console, or Zoho rejects
  // the consent request with "Invalid Redirect Uri" before the user ever sees
  // the grant screen. GET /api/zoho-books/callback-url below exposes this so
  // the Paramètres page can show the admin exactly what to register.
  function getZohoBooksCallbackUrl(req: any): string {
    // Lets the admin pin the exact registered URI, mirroring ZOHO_REDIRECT_URI
    // for Zoho Invoice. Separate var: the two paths differ, so one value can't
    // serve both.
    if (process.env.ZOHO_BOOKS_REDIRECT_URI) return process.env.ZOHO_BOOKS_REDIRECT_URI;
    // 'https' fallback: behind a proxy that doesn't set x-forwarded-proto,
    // req.protocol reports the internal 'http' hop and the resulting
    // redirect_uri no longer matches the registered https one.
    const proto = req.headers['x-forwarded-proto'] || req.protocol || 'https';
    const host = req.headers['x-forwarded-host'] || req.get('host');
    return `${proto}://${host}/api/zoho-books/callback`;
  }

  // GET /api/zoho-books/status
  app.get('/api/zoho-books/status', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { data: settings } = await supabaseAdmin.from('settings').select('zoho_client_id, zoho_client_secret, zoho_org_id, zoho_books_org_id, zoho_data_center, zoho_books_refresh_token').eq('tenant_id', tenantId).single();
      res.json({
        // Books' own token: reading zoho_refresh_token here reported "connected"
        // as soon as Zoho *Invoice* was connected, so the UI hid the Connect
        // button and every Books call then failed on a token that had no
        // ZohoBooks scope.
        connected: !!(settings as any)?.zoho_books_refresh_token,
        has_credentials: !!((settings as any)?.zoho_client_id && (settings as any)?.zoho_client_secret && ((settings as any)?.zoho_books_org_id || (settings as any)?.zoho_org_id)),
      });
    } catch (error: any) {
      console.error("[GET /api/zoho-books/status]", error);
      res.status(500).json({ error: error.message });
    }
  });

  // GET /api/zoho-books/callback-url  — the redirect URI this server will
  // actually send Zoho, for the admin to register in the Zoho API console.
  app.get('/api/zoho-books/callback-url', (req, res) => {
    res.json({ url: getZohoBooksCallbackUrl(req) });
  });

  // GET /api/zoho-books/auth  — returns the Zoho OAuth consent-screen URL
  // (Books scope) for the authenticated caller's tenant. Called via an
  // authenticated fetch; the frontend navigates to the returned URL itself.
  app.get('/api/zoho-books/auth', async (req: any, res: any) => {
    try {
      const tenantId = await requireTenantAdmin(req.user.id);
      const { data: settings } = await supabaseAdmin.from('settings').select('zoho_client_id, zoho_data_center').eq('tenant_id', tenantId).single();
      if (!(settings as any)?.zoho_client_id) {
        return res.status(400).json({ error: 'Zoho credentials not configured' });
      }
      const dc = (settings as any).zoho_data_center || 'com';
      const redirectUri = getZohoBooksCallbackUrl(req);
      const authUrl = new URL(`https://accounts.zoho.${dc}/oauth/v2/auth`);
      authUrl.searchParams.set('client_id', (settings as any).zoho_client_id);
      authUrl.searchParams.set('response_type', 'code');
      authUrl.searchParams.set('redirect_uri', redirectUri);
      authUrl.searchParams.set('scope', 'ZohoBooks.fullaccess.all');
      authUrl.searchParams.set('access_type', 'offline');
      authUrl.searchParams.set('prompt', 'consent');
      // One-time nonce mapping back to this tenant — see server/oauthState.ts.
      authUrl.searchParams.set('state', await createOAuthState(tenantId));
      res.json({ url: authUrl.toString() });
    } catch (error: any) {
      console.error("[GET /api/zoho-books/auth]", error);
      res.status(error.status || 500).json({ error: error.message });
    }
  });

  // GET /api/zoho-books/callback  — Zoho redirects here after user grants
  // access. No JWT on this request — the tenant comes from the one-time
  // state nonce issued by /api/zoho-books/auth above.
  app.get('/api/zoho-books/callback', async (req: any, res: any) => {
    const { code, error: oauthError, state } = req.query as any;
    const consumed = await consumeOAuthState(state);
    const tenantId = consumed?.tenantId;
    if (oauthError || !code || !tenantId) {
      // `state` misses when the nonce expired (10 min), was already consumed, or
      // was minted by a server process that has since restarted — distinct from
      // Zoho refusing the grant, and worth telling the user apart.
      const reason = oauthError ? oauthErrorParam(oauthError) : (!code ? 'no_code' : 'expired_state');
      console.error('[GET /api/zoho-books/callback] no grant', { reason });
      return res.redirect(`/settings?zoho_books_error=${reason}`);
    }
    try {
      const { data: settings } = await supabaseAdmin.from('settings').select('zoho_client_id, zoho_client_secret, zoho_data_center').eq('tenant_id', tenantId).single();
      const dc = (settings as any)?.zoho_data_center || 'com';
      const redirectUri = getZohoBooksCallbackUrl(req);
      const params = new URLSearchParams({
        code, client_id: (settings as any).zoho_client_id,
        client_secret: (settings as any).zoho_client_secret,
        redirect_uri: redirectUri, grant_type: 'authorization_code',
      });
      const tokenRes = await fetchWithTimeout(`https://accounts.zoho.${dc}/oauth/v2/token`, { method: 'POST', body: params }, ZOHO_TIMEOUT_MS);
      const body = await tokenRes.json() as any;
      if (!body?.refresh_token) {
        // Zoho answers 200 with an { error } body here (invalid_client,
        // invalid_code, redirect_uri mismatch, ...). Logging and forwarding the
        // code is the only way an admin can tell which of their console
        // settings is wrong — the old bare `zoho_books_error=1` said nothing.
        console.error('[GET /api/zoho-books/callback] token exchange failed', { status: tokenRes.status, error: body?.error });
        return res.redirect(`/settings?zoho_books_error=${oauthErrorParam(body?.error)}`);
      }
      zohoBooksAccessTokenCache.delete(tenantId);
      // zoho_books_refresh_token, not zoho_refresh_token: the two integrations
      // ask for different scopes, so storing both in one column meant
      // connecting Books silently broke Zoho Invoice and vice versa.
      await supabaseAdmin.from('settings').update({ zoho_books_refresh_token: encryptSecret(body.refresh_token) }).eq('tenant_id', tenantId);
      res.redirect('/settings?zoho_books_connected=1');
    } catch (error: any) {
      console.error('[GET /api/zoho-books/callback]', error?.message || error);
      res.redirect('/settings?zoho_books_error=1');
    }
  });

  // DELETE /api/zoho-books/disconnect
  app.delete('/api/zoho-books/disconnect', async (req: any, res: any) => {
    try {
      const tenantId = await requireTenantAdmin(req.user.id);
      zohoBooksAccessTokenCache.delete(tenantId);
      // Only Books' token — this used to null zoho_refresh_token, so
      // disconnecting Books also disconnected Zoho Invoice.
      await supabaseAdmin.from('settings').update({ zoho_books_refresh_token: null }).eq('tenant_id', tenantId);
      const userName = await getUserName(tenantId, req.user.id, req.user.email);
      logActivity(tenantId, req.user.id, userName, 'Déconnexion de Zoho Books', '', tenantId, 'integration', 'Intégrations');
      res.json({ success: true });
    } catch (error: any) {
      console.error("[DELETE /api/zoho-books/disconnect]", error);
      res.status(error.status || 500).json({ error: error.message });
    }
  });

  // POST /api/zoho-books/sync  — sync invoices/estimates with Zoho Books
  app.post('/api/zoho-books/sync', async (req: any, res: any) => {
    try {
      const tenantId = await requireTenantAdmin(req.user.id);
      const { data: settings } = await supabaseAdmin.from('settings').select('*').eq('tenant_id', tenantId).single();
      if (!(settings as any)?.zoho_books_refresh_token) {
        return res.status(400).json({ error: 'Zoho Books non connecté' });
      }
      const dc = (settings as any).zoho_data_center || 'com';
      const orgId = (settings as any).zoho_books_org_id || (settings as any).zoho_org_id;
      const apiBase = `https://books.zoho.${dc}/api/v3`;
      const accessToken = await getZohoBooksAccessToken(tenantId, settings as any);
      const headers = {
        Authorization: `Zoho-oauthtoken ${accessToken}`,
        'Content-Type': 'application/json',
      };

      let pushed = 0, pulled = 0, remaining = 0, deletedUpstream = 0;
      const errors: string[] = [];

      // Push local invoices not yet in Zoho Books
      try {
        const { data: localInvoices, error: localInvoicesErr } = await supabaseAdmin
          .from('invoices')
          .select('*, invoice_items(*), projects(name, project_code, address)')
          .eq('tenant_id', tenantId)
          .or('zoho_invoice_id.is.null,zoho_invoice_id.eq.');
        // See the matching note in zohoInvoice.ts: a failed query used to be
        // silently treated as "no invoices to push".
        if (localInvoicesErr) throw new Error(`Lecture des factures locales échouée: ${localInvoicesErr.message}`);

        // Ni avoir ni facture annulée avant d'avoir atteint Zoho (voir zohoInvoice.ts).
        const invoicesArr = (localInvoices || [])
          .filter((inv: any) => inv.invoice_type !== 'avoir' && inv.status !== 'Cancelled')
          .map((inv: any) => ({
          ...inv, items: inv.invoice_items || [], project_name: inv.projects?.name || null,
          project_code: inv.projects?.project_code || null, project_address: inv.projects?.address || null,
        }));
        // Bounded per run — see the matching note in zohoInvoice.ts.
        const toPush = invoicesArr.slice(0, ZOHO_MAX_PUSH_PER_RUN);
        remaining = invoicesArr.length - toPush.length;

        const taxes = toPush.length ? await fetchZohoBooksTaxes(apiBase, orgId, headers) : null;
        for (const inv of toPush) {
          try {
            // This payload used to read client_name, number and date — none of
            // which are columns on `invoices` (see supabase/schema.sql). Every
            // invoice therefore went to Zoho Books as customer "Client", with
            // its UUID as the invoice number and today's date, carrying a single
            // untaxed line. These are the real columns, mapped the same way the
            // Zoho Invoice push maps them.
            const clientInfo = await loadInvoiceClientContact(supabaseAdmin, tenantId, inv);
            const customerName = clientInfo?.name || inv.project_name || inv.description || 'Client';
            const customerId = await getOrCreateZohoBooksCustomer(apiBase, orgId, headers, clientInfo || { name: customerName });
            const affaire: ZohoAffaireInfo = { projectCode: inv.project_code, projectName: inv.project_name, projectAddress: inv.project_address };
            const payload = {
              customer_id: customerId,
              invoice_number: inv.invoice_number || undefined,
              date: zohoDate(inv.issue_date) || new Date().toISOString().split('T')[0],
              due_date: zohoDate(inv.due_date),
              line_items: await buildZohoBooksLineItemsWithArticles(apiBase, orgId, headers, inv, affaire, taxes),
              notes: inv.description || undefined,
            };
            const resp = await fetchWithTimeout(`${apiBase}/invoices?organization_id=${orgId}`, {
              method: 'POST', headers, body: JSON.stringify(payload),
            }, ZOHO_TIMEOUT_MS);
            const respData = await resp.json() as any;
            const zohoId = respData?.invoice?.invoice_id;
            if (zohoId) {
              await supabaseAdmin.from('invoices').update({ zoho_invoice_id: zohoId }).eq('id', inv.id).eq('tenant_id', tenantId);
              pushed++;
              const ecart = ecartTtc(inv, respData?.invoice?.total, 'Zoho Books');
              if (ecart) errors.push(`${inv.invoice_number || inv.id} : ${ecart}`);
            } else if (isRateLimited(resp.status, respData)) {
              // Zoho's limiter only reopens on a timer — continuing would burn
              // the rest of the request on calls that are all going to be refused.
              remaining += toPush.length - pushed;
              errors.push('Limite de requêtes Zoho atteinte. Relancez la synchronisation dans quelques minutes.');
              break;
            } else if (respData?.message) {
              errors.push(`Envoi échoué (${inv.invoice_number || inv.id}): ${respData.message}`);
            }
          } catch (err: any) {
            console.error("[POST /api/zoho-books/sync]", err);
            errors.push(`Envoi échoué (${inv.invoice_number || inv.id}): ${err.message}`);
          }
        }
      } catch (err: any) {
        console.error("[POST /api/zoho-books/sync]", err);
        errors.push(`Envoi échoué: ${err.message}`);
      }

      // Pull status updates from Zoho Books
      try {
        // Paginated: this used to fetch one default-sized page and stop, so a
        // tenant past that first page silently stopped receiving status updates.
        const zohoInvoices: any[] = [];
        // Ne vaut « liste complète » que si la dernière page dit elle-même
        // qu'il n'y en a plus — voir la même note dans zohoInvoice.ts.
        let fullyFetched = false;
        for (let page = 1; page <= ZOHO_MAX_PULL_PAGES; page++) {
          const resp = await fetchWithTimeout(
            `${apiBase}/invoices?organization_id=${orgId}&status=all&page=${page}&per_page=${ZOHO_PAGE_SIZE}`,
            { headers },
            ZOHO_TIMEOUT_MS,
          );
          const respData = await resp.json() as any;
          zohoInvoices.push(...(respData?.invoices || []));
          if (!respData?.page_context?.has_more_page) { fullyFetched = true; break; }
        }

        // One query for the whole batch instead of one per Zoho invoice.
        const localByZohoId = await localInvoicesByZohoId(
          supabaseAdmin, tenantId, zohoInvoices.map((z: any) => z.invoice_id),
        );
        for (const zohoInv of zohoInvoices) {
          const local = localByZohoId.get(zohoInv.invoice_id);
          if (!local) {
            // A Zoho Books invoice ArchiOffice has never recorded — see the
            // matching note in zohoInvoice.ts. This used to `continue` here too,
            // so nothing already in Zoho Books at connection time ever appeared
            // in ArchiOffice. Same customer resolution as Zoho Invoice's pull.
            let complete: any;
            try {
              complete = await avecMontantsZoho(zohoInv, async () => {
                const resp = await fetchWithTimeout(`${apiBase}/invoices/${encodeURIComponent(zohoInv.invoice_id)}?organization_id=${orgId}`, { headers }, ZOHO_TIMEOUT_MS);
                const body = await resp.json() as any;
                if (isRateLimited(resp.status, body)) throw Object.assign(new Error('Limite de requêtes Zoho atteinte. Relancez la synchronisation dans quelques minutes.'), { rateLimited: true });
                return body?.invoice;
              });
            } catch (err: any) {
              if (err.rateLimited) throw err;
              errors.push(`Import échoué (${zohoInv.invoice_number || zohoInv.invoice_id}): ${err.message}`);
              continue;
            }
            const clientId = await resolveZohoBooksCustomerAsLocalContact(apiBase, orgId, headers, supabaseAdmin, tenantId, zohoInv.customer_id, zohoInv.customer_name);
            const { error: importErr } = await supabaseAdmin
              .from('invoices').insert(zohoInvoiceToLocalRow(complete, tenantId, clientId, 'zoho_books'));
            if (importErr) {
              console.error("[POST /api/zoho-books/sync] import", importErr);
              errors.push(`Import échoué (${zohoInv.invoice_number || zohoInv.invoice_id}): ${importErr.message}`);
            } else {
              pulled++;
            }
            continue;
          }
          // Shared with the Zoho Invoice route: this used to keep its own map to
          // lowercase values ('paid', 'sent', 'cancelled'), none of which are
          // valid for invoices.status ('Draft' | 'Sent' | 'Paid' | 'Overdue'),
          // so a Books pull wrote statuses the app couldn't render.
          if (await applyZohoStatusToLocal(supabaseAdmin, tenantId, local, zohoInv, 'zoho_books')) pulled++;
        }

        const encaissements = await synchroniserEncaissementsZoho(supabaseAdmin, tenantId, zohoInvoices, async (id) => {
          const resp = await fetchWithTimeout(`${apiBase}/invoices/${encodeURIComponent(id)}?organization_id=${orgId}`, { headers }, ZOHO_TIMEOUT_MS);
          const body = await resp.json() as any;
          if (isRateLimited(resp.status, body)) throw Object.assign(new Error('Limite de requêtes Zoho atteinte.'), { rateLimited: true });
          return body?.invoice ?? null;
        });
        errors.push(...encaissements.erreurs);
        remaining += encaissements.restants;

        // Voir la même note dans zohoInvoice.ts : une facture supprimée côté
        // Zoho Books disparaît simplement de cette liste, sans que rien ne
        // le signale localement — seulement quand la pagination a couvert
        // la liste entière.
        if (fullyFetched) {
          deletedUpstream = await flagInvoicesDeletedUpstream(
            supabaseAdmin, tenantId, zohoInvoices.map((z: any) => z.invoice_id),
          );
        }
      } catch (err: any) {
        console.error("[POST /api/zoho-books/sync]", err);
        errors.push(`Récupération échouée: ${err.message}`);
      }

      const userName = await getUserName(tenantId, req.user.id, req.user.email);
      logActivity(tenantId, req.user.id, userName, `Synchronisation Zoho Books (${pushed} envoyée(s), ${pulled} reçue(s)${deletedUpstream ? `, ${deletedUpstream} signalée(s) supprimée(s) côté Zoho` : ''})`, '', tenantId, 'integration', 'Intégrations');
      res.json({ pushed, pulled, deletedUpstream, remaining, errors });
    } catch (error: any) {
      console.error('[Zoho Books sync error]', error.message);
      res.status(error.status || 500).json({ error: error.message || 'Sync échouée' });
    }
  });
}
