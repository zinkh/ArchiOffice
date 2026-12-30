// Annulation des factures synchronisée avec Zoho, avoir, facture rectificative
// et historique (server/routes/invoiceCancellation.ts, server/zohoSync.ts,
// supabase/migrate_invoice_cancellation.sql).
//
// Constat d'origine : une facture annulée (« void ») dans Zoho redevenait un
// brouillon dans ArchiOffice, sans trace de l'annulation.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import axios from 'axios';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';
import { mapZohoStatus, zohoInvoiceToLocalRow, zohoTimestamp } from '../server/zohoSync';

let app: Express;
beforeAll(async () => { app = await getTestApp(); });
afterEach(() => { vi.restoreAllMocks(); });

const zohoSettings = (tenantId: string) => ({ tenant_id: tenantId, zoho_refresh_token: 'rt', zoho_client_id: 'cid', zoho_client_secret: 'sec', zoho_org_id: 'org' });

/** Zoho simulé : `lists` par valeur de filter_by ('' pour la liste par défaut). */
function mockZoho(lists: Record<string, any[]>, opts: { voidFails?: boolean; posts?: { url: string; body: any }[] } = {}) {
  vi.spyOn(axios, 'post').mockImplementation(async (url: string, body: any) => {
    opts.posts?.push({ url, body });
    if (url.includes('/oauth/v2/token')) return { data: { access_token: 'tok', expires_in: 3600 } } as any;
    if (url.includes('/status/void')) {
      if (opts.voidFails) throw Object.assign(new Error('refus'), { response: { data: { message: 'Facture verrouillée' } } });
      return { data: { code: 0 } } as any;
    }
    if (url.endsWith('/contacts')) return { data: { contact: { contact_id: 'cust-1' } } } as any;
    if (url.endsWith('/items')) return { data: { item: { item_id: 'item-1' } } } as any;
    if (url.endsWith('/creditnotes')) return { data: { creditnote: { creditnote_id: 'cn-1', creditnote_number: 'CN-00001' } } } as any;
    if (url.endsWith('/invoices')) return { data: { invoice: { invoice_id: 'zoho-new' } } } as any;
    return { data: {} } as any;
  });
  vi.spyOn(axios, 'get').mockImplementation(async (url: string, config: any) => {
    if (url.endsWith('/contacts')) return { data: { contacts: [] } } as any;
    if (url.endsWith('/items')) return { data: { items: [] } } as any;
    if (url.endsWith('/settings/taxes')) return { data: { taxes: [{ tax_id: 'T20', tax_percentage: 20 }] } } as any;
    if (url.endsWith('/creditnotes')) return { data: { creditnotes: [] } } as any;
    if (url.endsWith('/invoices')) return { data: { invoices: lists[config?.params?.filter_by || ''] || [] } } as any;
    if (url.includes('/invoices/')) return { data: { invoice: { status: 'sent' } } } as any;
    return { data: {} } as any;
  });
}

describe('mapZohoStatus', () => {
  it('traduit « void » en Cancelled, plus en Draft', () => {
    expect(mapZohoStatus('void')).toBe('Cancelled');
    expect(mapZohoStatus('VOID')).toBe('Cancelled');
  });

  it('lit un horodatage Zoho avec décalage horaire', () => {
    expect(zohoTimestamp('2026-12-18T10:12:03+0100')).toBe('2026-12-18T09:12:03.000Z');
    expect(zohoTimestamp('n importe quoi')).toBeNull();
  });

  it('une facture déjà annulée chez Zoho arrive annulée, avec sa date et son origine', () => {
    const row = zohoInvoiceToLocalRow({ invoice_id: 'z', status: 'void', total: 120, last_modified_time: '2026-12-10T08:00:00+0100' }, 't', null, 'zoho_invoice');
    expect(row.status).toBe('Cancelled');
    expect(row.cancelled_at).toBe('2026-12-10T07:00:00.000Z');
    expect(row.cancelled_source).toBe('zoho_invoice');
    const sent = zohoInvoiceToLocalRow({ invoice_id: 'z2', status: 'sent', total: 120 }, 't');
    expect(sent).not.toHaveProperty('cancelled_at');
  });
});

describe('Synchro Zoho : annulation répercutée dans ArchiOffice', () => {
  it('une facture annulée dans Zoho passe à Annulée, avec date, origine et historique', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    fakeSupabaseAdmin.seed('settings', [zohoSettings(tenantId)]);
    fakeSupabaseAdmin.seed('invoices', [{ id: `${tenantId}-a`, tenant_id: tenantId, zoho_invoice_id: 'z-a', status: 'Sent', invoice_number: 'F-2026-30' }]);
    mockZoho({ '': [{ invoice_id: 'z-a', status: 'void', last_modified_time: '2026-12-18T10:00:00+0100' }] });

    const res = await request(app).post('/api/zoho/sync').set(authHeader(token));
    expect(res.status).toBe(200);
    expect(res.body.cancelledUpstream).toBe(1);
    const row = fakeSupabaseAdmin.getTable('invoices').find(i => i.id === `${tenantId}-a`);
    expect(row?.status).toBe('Cancelled');
    expect(row?.cancelled_at).toBe('2026-12-18T09:00:00.000Z');
    expect(row?.cancelled_source).toBe('zoho_invoice');
    const events = fakeSupabaseAdmin.getTable('invoice_status_events').filter(e => e.invoice_id === `${tenantId}-a`);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ from_status: 'Sent', to_status: 'Cancelled', source: 'zoho_invoice', kind: 'cancelled' });
  });

  it('reprise : une facture annulée absente de la liste par défaut est lue par le filtre « void », pas signalée supprimée', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    fakeSupabaseAdmin.seed('settings', [zohoSettings(tenantId)]);
    // L'ancienne synchro l'avait ramenée à Draft.
    fakeSupabaseAdmin.seed('invoices', [{ id: `${tenantId}-b`, tenant_id: tenantId, zoho_invoice_id: 'z-b', status: 'Draft' }]);
    mockZoho({ '': [], 'Status.Void': [{ invoice_id: 'z-b', status: 'void' }] });

    const res = await request(app).post('/api/zoho/sync').set(authHeader(token));
    expect(res.body.deletedUpstream).toBe(0);
    const row = fakeSupabaseAdmin.getTable('invoices').find(i => i.id === `${tenantId}-b`);
    expect(row?.status).toBe('Cancelled');
    expect(row?.accounting_deleted_at ?? null).toBeNull();
  });

  it('une annulation levée dans Zoho lève l\'annulation locale', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    fakeSupabaseAdmin.seed('settings', [zohoSettings(tenantId)]);
    fakeSupabaseAdmin.seed('invoices', [{ id: `${tenantId}-c`, tenant_id: tenantId, zoho_invoice_id: 'z-c', status: 'Cancelled', cancelled_at: '2026-12-01T00:00:00Z', cancelled_source: 'zoho_invoice' }]);
    mockZoho({ '': [{ invoice_id: 'z-c', status: 'draft' }] });

    await request(app).post('/api/zoho/sync').set(authHeader(token));
    const row = fakeSupabaseAdmin.getTable('invoices').find(i => i.id === `${tenantId}-c`);
    expect(row?.status).toBe('Draft');
    expect(row?.cancelled_at).toBeNull();
    expect(fakeSupabaseAdmin.getTable('invoice_status_events').find(e => e.invoice_id === `${tenantId}-c`)?.kind).toBe('restored');
  });

  it('ne pousse ni une facture annulée jamais envoyée, ni un avoir comme facture ; pousse l\'avoir émis comme note de crédit', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    fakeSupabaseAdmin.seed('settings', [zohoSettings(tenantId)]);
    fakeSupabaseAdmin.seed('invoices', [
      { id: `${tenantId}-orig`, tenant_id: tenantId, zoho_invoice_id: 'z-orig', status: 'Cancelled', invoice_number: 'F-2026-30', amount: 100 },
      { id: `${tenantId}-x`, tenant_id: tenantId, zoho_invoice_id: null, status: 'Cancelled', amount: 50 },
      { id: `${tenantId}-av`, tenant_id: tenantId, zoho_invoice_id: null, invoice_type: 'avoir', status: 'Sent', invoice_number: 'AV-2026-031', amount: -100, corrects_invoice_id: `${tenantId}-orig` },
    ]);
    const posts: { url: string; body: any }[] = [];
    mockZoho({ '': [{ invoice_id: 'z-orig', status: 'void' }] }, { posts });

    const res = await request(app).post('/api/zoho/sync').set(authHeader(token));
    expect(res.status).toBe(200);
    expect(posts.filter(p => p.url.endsWith('/invoices'))).toHaveLength(0);
    const cn = posts.find(p => p.url.endsWith('/creditnotes'));
    expect(cn?.body.line_items[0].rate).toBe(100);
    expect(cn?.body.notes).toContain('F-2026-30');
    expect(cn?.body.creditnote_number).toBe('AV-2026-031');
    expect(fakeSupabaseAdmin.getTable('invoices').find(i => i.id === `${tenantId}-av`)?.zoho_creditnote_id).toBe('cn-1');
  });
});

describe('POST /api/invoices/:id/cancel', () => {
  function setup(invoice: Record<string, unknown>, settings: Record<string, unknown> | null = null) {
    const tenantId = makeTenant();
    const admin = makeUser(tenantId, 'admin');
    if (settings) fakeSupabaseAdmin.seed('settings', [{ ...settings, tenant_id: tenantId }]);
    const id = `${tenantId}-inv`;
    fakeSupabaseAdmin.seed('invoices', [{ id, tenant_id: tenantId, invoice_number: 'FAC-2026-010', status: 'Sent', amount: 1000, ...invoice }]);
    return { tenantId, admin, id };
  }

  it('annule dans Zoho puis localement, avec motif et historique', async () => {
    const { tenantId, admin, id } = setup({ zoho_invoice_id: 'z-1' }, zohoSettings('x'));
    const posts: { url: string; body: any }[] = [];
    mockZoho({}, { posts });
    const res = await request(app).post(`/api/invoices/${id}/cancel`).set(authHeader(admin.token)).send({ reason: 'Erreur de montant' });
    expect(res.status).toBe(200);
    expect(res.body.zoho_voided).toBe(true);
    expect(posts.some(p => p.url.endsWith('/invoices/z-1/status/void'))).toBe(true);
    const row = fakeSupabaseAdmin.getTable('invoices').find(i => i.id === id);
    expect(row).toMatchObject({ status: 'Cancelled', cancelled_source: 'archioffice', cancellation_reason: 'Erreur de montant' });
    expect(fakeSupabaseAdmin.getTable('invoice_status_events').some(e => e.invoice_id === id && e.kind === 'cancelled' && e.tenant_id === tenantId)).toBe(true);
  });

  it('si Zoho refuse, rien ne change ici (502)', async () => {
    const { admin, id } = setup({ zoho_invoice_id: 'z-2' }, zohoSettings('x'));
    mockZoho({}, { voidFails: true });
    const res = await request(app).post(`/api/invoices/${id}/cancel`).set(authHeader(admin.token)).send({});
    expect(res.status).toBe(502);
    expect(res.body.code).toBe('ZOHO_VOID_FAILED');
    expect(fakeSupabaseAdmin.getTable('invoices').find(i => i.id === id)?.status).toBe('Sent');
  });

  it('une facture liée à Zoho alors que Zoho est déconnecté est refusée', async () => {
    const { admin, id } = setup({ zoho_invoice_id: 'z-3' });
    const res = await request(app).post(`/api/invoices/${id}/cancel`).set(authHeader(admin.token)).send({});
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('ZOHO_NOT_CONNECTED');
  });

  it('un brouillon se supprime, il ne s\'annule pas ; une facture déjà annulée non plus', async () => {
    const draft = setup({ status: 'Draft' });
    expect((await request(app).post(`/api/invoices/${draft.id}/cancel`).set(authHeader(draft.admin.token)).send({})).status).toBe(409);
    const done = setup({ status: 'Cancelled' });
    expect((await request(app).post(`/api/invoices/${done.id}/cancel`).set(authHeader(done.admin.token)).send({})).body.code).toBe('ALREADY_CANCELLED');
  });

  it('le chef de projet ne peut pas annuler', async () => {
    const { tenantId, id } = setup({});
    const pm = makeUser(tenantId, 'pm');
    expect((await request(app).post(`/api/invoices/${id}/cancel`).set(authHeader(pm.token)).send({})).status).toBe(403);
  });

  it('une facture d\'un autre cabinet est introuvable', async () => {
    const { id } = setup({});
    const other = makeTenant();
    const intruder = makeUser(other, 'admin');
    expect((await request(app).post(`/api/invoices/${id}/cancel`).set(authHeader(intruder.token)).send({})).status).toBe(404);
  });

  it('PUT ne rouvre pas une facture annulée et n\'annule pas sans passer par l\'action dédiée', async () => {
    const cancelled = setup({ status: 'Cancelled' });
    const reopen = await request(app).put(`/api/invoices/${cancelled.id}`).set(authHeader(cancelled.admin.token)).send({ status: 'Sent' });
    expect(reopen.status).toBe(409);
    expect(reopen.body.code).toBe('INVOICE_CANCELLED');
    const sent = setup({});
    const shortcut = await request(app).put(`/api/invoices/${sent.id}`).set(authHeader(sent.admin.token)).send({ status: 'Cancelled' });
    expect(shortcut.status).toBe(409);
    expect(shortcut.body.code).toBe('USE_CANCEL_ROUTE');
  });
});

describe('Avoir, facture rectificative et historique', () => {
  function setupCancelled() {
    const tenantId = makeTenant();
    const admin = makeUser(tenantId, 'admin');
    const id = `${tenantId}-orig`;
    fakeSupabaseAdmin.seed('invoices', [{
      id, tenant_id: tenantId, invoice_number: 'FAC-2026-012', status: 'Cancelled', invoice_type: 'acompte',
      amount: 1000, tax_amount: 200, total_amount: 1200, issue_date: '2026-11-02', project_id: null,
      affaire_invoice_number: '26014-ACO-02', phases: [{ phase_id: 'esq', phase_name: 'ESQ', avancement_pct: 100, montant_phase: 1000 }],
      cancelled_at: '2026-12-18T09:00:00Z', cancelled_source: 'zoho_invoice',
    }]);
    fakeSupabaseAdmin.seed('invoice_items', [{ id: `${tenantId}-it`, tenant_id: tenantId, invoice_id: id, description: 'Honoraires ESQ', quantity: 1, unit_price: 1000, vat_rate: 20 }]);
    fakeSupabaseAdmin.seed('notes_honoraires', [{ id: `${tenantId}-note`, tenant_id: tenantId, invoice_id: id, numero: 'NH-02' }]);
    return { tenantId, admin, id };
  }

  it('l\'avoir reprend la facture en montants négatifs et la cite ; un second est refusé', async () => {
    const { tenantId, admin, id } = setupCancelled();
    const res = await request(app).post(`/api/invoices/${id}/avoir`).set(authHeader(admin.token)).send({});
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ invoice_type: 'avoir', corrects_invoice_id: id, amount: -1000, tax_amount: -200, total_amount: -1200, status: 'Draft' });
    expect(res.body.invoice_number).toMatch(/^AV-\d{4}-\d{3}$/);
    expect(res.body.description).toContain('FAC-2026-012');
    const items = fakeSupabaseAdmin.getTable('invoice_items').filter(i => i.invoice_id === res.body.id);
    expect(items[0].unit_price).toBe(-1000);
    const again = await request(app).post(`/api/invoices/${id}/avoir`).set(authHeader(admin.token)).send({});
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('AVOIR_EXISTS');
    expect(fakeSupabaseAdmin.getTable('invoice_status_events').some(e => e.invoice_id === id && e.kind === 'avoir' && e.tenant_id === tenantId)).toBe(true);
  });

  it('la rectificative reprend la facture en brouillon, avec la mention « annule et remplace », et la note la suit', async () => {
    const { tenantId, admin, id } = setupCancelled();
    const res = await request(app).post(`/api/invoices/${id}/rectificative`).set(authHeader(admin.token)).send({});
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ corrects_invoice_id: id, invoice_type: 'acompte', amount: 1000, status: 'Draft', affaire_invoice_number: '26014-ACO-02' });
    expect(res.body.description).toContain('annule et remplace la facture N° FAC-2026-012');
    expect(res.body.notes_relinked).toBe(1);
    expect(fakeSupabaseAdmin.getTable('notes_honoraires').find(n => n.id === `${tenantId}-note`)?.invoice_id).toBe(res.body.id);
    expect((await request(app).post(`/api/invoices/${id}/rectificative`).set(authHeader(admin.token)).send({})).body.code).toBe('RECTIFICATIVE_EXISTS');
  });

  it('une facture non annulée ne se remplace pas par une rectificative', async () => {
    const tenantId = makeTenant();
    const admin = makeUser(tenantId, 'admin');
    fakeSupabaseAdmin.seed('invoices', [{ id: `${tenantId}-s`, tenant_id: tenantId, status: 'Sent', amount: 10 }]);
    const res = await request(app).post(`/api/invoices/${tenantId}-s/rectificative`).set(authHeader(admin.token)).send({});
    expect(res.body.code).toBe('NOT_CANCELLED');
  });

  it('l\'historique rend la chaîne des pièces et les événements, du plus récent au plus ancien', async () => {
    const { admin, id } = setupCancelled();
    await request(app).post(`/api/invoices/${id}/avoir`).set(authHeader(admin.token)).send({});
    const rect = await request(app).post(`/api/invoices/${id}/rectificative`).set(authHeader(admin.token)).send({});
    // Depuis la rectificative comme depuis l'origine : la même chaîne.
    const res = await request(app).get(`/api/invoices/${rect.body.id}/history`).set(authHeader(admin.token));
    expect(res.status).toBe(200);
    expect(res.body.chain.map((c: any) => c.id)).toContain(id);
    expect(res.body.chain).toHaveLength(3);
    expect(res.body.events.map((e: any) => e.kind)).toEqual(expect.arrayContaining(['avoir', 'rectificative']));
  });
});
