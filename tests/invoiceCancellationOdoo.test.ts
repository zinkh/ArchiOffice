// Annulation des factures synchronisée avec Odoo (server/routes/odoo.ts,
// server/routes/invoiceCancellation.ts, supabase/migrate_invoice_cancellation_odoo.sql).
//
// Constat d'origine : la synchro Odoo ne lisait pas `state`. Une facture
// annulée dans Odoo restait due dans ArchiOffice, une facture extournée par un
// avoir y redevenait un brouillon, et l'annulation depuis ArchiOffice était
// refusée pour une facture liée à Odoo.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import axios from 'axios';
import dns from 'dns/promises';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';
import { mapOdooMoveStatus, odooTimestamp } from '../server/routes/odoo';

let app: Express;
beforeAll(async () => { app = await getTestApp(); });
afterEach(() => { vi.restoreAllMocks(); });

const odooSettings = (tenantId: string) => ({ tenant_id: tenantId, odoo_url: 'https://odoo.example.test', odoo_db: 'db', odoo_username: 'user', odoo_api_key: 'key' });

/**
 * Odoo simulé : `moves` est la table account.move, modifiée par les appels
 * (button_draft, button_cancel, action_post, create). `calls` garde la trace.
 */
function mockOdoo(moves: any[], opts: { cancelFails?: boolean; calls?: { model: string; method: string; args: any[] }[] } = {}) {
  vi.spyOn(dns, 'lookup').mockResolvedValue([{ address: '93.184.216.34', family: 4 }] as any);
  vi.spyOn(axios, 'post').mockImplementation(async (_url: string, body: any) => {
    const { model, method, args } = body.params;
    opts.calls?.push({ model, method, args });
    if (model === 'account.tax') return { data: { result: [{ id: 9, name: '20% S', amount: 20, price_include: false }] } } as any;
    if (model !== 'account.move') {
      if (method === 'search_read') return { data: { result: [] } } as any;
      if (method === 'create') return { data: { result: 900 } } as any;
      return { data: { result: true } } as any;
    }
    const byId = (id: number) => moves.find(m => m.id === id);
    if (method === 'search_read') {
      const domain: any[] = args[0] || [];
      const rows = moves.filter(m => domain.every(([field, op, value]: any[]) =>
        op === 'in' ? value.includes(m[field]) : m[field] === value));
      return { data: { result: rows } } as any;
    }
    if (method === 'button_draft') { for (const id of args[0]) byId(id).state = 'draft'; return { data: { result: true } } as any; }
    if (method === 'button_cancel') {
      if (opts.cancelFails) return { data: { error: { message: 'Odoo', data: { message: 'Pièce lettrée' } } } } as any;
      for (const id of args[0]) byId(id).state = 'cancel';
      return { data: { result: true } } as any;
    }
    if (method === 'action_post') { for (const id of args[0]) { byId(id).state = 'posted'; if (byId(id).name === '/') byId(id).name = `RINV/2026/${id}`; } return { data: { result: true } } as any; }
    if (method === 'create') {
      const id = 500 + moves.length;
      moves.push({ id, name: '/', state: 'draft', payment_state: 'not_paid', ...args[0] });
      return { data: { result: id } } as any;
    }
    return { data: { result: true } } as any;
  });
}

describe('mapOdooMoveStatus', () => {
  it('lit `state` avant `payment_state` : annulée, extournée, brouillon, payée', () => {
    expect(mapOdooMoveStatus({ state: 'cancel', payment_state: 'not_paid' })).toBe('Cancelled');
    expect(mapOdooMoveStatus({ state: 'posted', payment_state: 'reversed' })).toBe('Cancelled');
    expect(mapOdooMoveStatus({ state: 'draft', payment_state: 'not_paid' })).toBe('Draft');
    expect(mapOdooMoveStatus({ state: 'posted', payment_state: 'paid' })).toBe('Paid');
    expect(mapOdooMoveStatus({ state: 'posted', payment_state: 'partial' })).toBe('Sent');
  });

  it('lit un horodatage Odoo (UTC sans fuseau)', () => {
    expect(odooTimestamp('2026-12-18 10:12:03')).toBe('2026-12-18T10:12:03.000Z');
    expect(odooTimestamp(false)).toBeNull();
  });
});

describe('Synchro Odoo : annulation répercutée dans ArchiOffice', () => {
  it('une facture annulée dans Odoo passe à Annulée, avec date, origine et historique, sans perdre son affaire', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    fakeSupabaseAdmin.seed('settings', [odooSettings(tenantId)]);
    fakeSupabaseAdmin.seed('invoices', [{ id: `${tenantId}-a`, tenant_id: tenantId, odoo_id: 41, status: 'Sent', invoice_number: 'INV/2026/41', project_id: 'proj-1', invoice_type: 'standard' }]);
    mockOdoo([{ id: 41, name: 'INV/2026/41', move_type: 'out_invoice', state: 'cancel', payment_state: 'not_paid', amount_untaxed: 100, amount_tax: 20, amount_total: 120, write_date: '2026-12-18 09:00:00', partner_id: false, reversed_entry_id: false }]);

    const res = await request(app).post('/api/odoo/sync').set(authHeader(token));
    expect(res.status).toBe(200);
    const row = fakeSupabaseAdmin.getTable('invoices').find(i => i.id === `${tenantId}-a`);
    expect(row?.status).toBe('Cancelled');
    expect(row?.cancelled_at).toBe('2026-12-18T09:00:00.000Z');
    expect(row?.cancelled_source).toBe('odoo');
    expect(row?.project_id).toBe('proj-1');
    const events = fakeSupabaseAdmin.getTable('invoice_status_events').filter(e => e.invoice_id === `${tenantId}-a`);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ from_status: 'Sent', to_status: 'Cancelled', source: 'odoo', kind: 'cancelled' });
  });

  it('une facture extournée par un avoir Odoo est annulée, et l\'avoir arrive comme avoir lié à elle', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    fakeSupabaseAdmin.seed('settings', [odooSettings(tenantId)]);
    fakeSupabaseAdmin.seed('invoices', [{ id: `${tenantId}-b`, tenant_id: tenantId, odoo_id: 42, status: 'Sent', invoice_number: 'INV/2026/42' }]);
    mockOdoo([
      { id: 43, name: 'RINV/2026/1', move_type: 'out_refund', state: 'posted', payment_state: 'paid', amount_untaxed: 100, amount_tax: 20, amount_total: 120, partner_id: false, reversed_entry_id: [42, 'INV/2026/42'], ref: 'Annulation' },
      { id: 42, name: 'INV/2026/42', move_type: 'out_invoice', state: 'posted', payment_state: 'reversed', amount_untaxed: 100, amount_tax: 20, amount_total: 120, partner_id: false, reversed_entry_id: false },
    ]);

    const res = await request(app).post('/api/odoo/sync').set(authHeader(token));
    expect(res.status).toBe(200);
    const rows = fakeSupabaseAdmin.getTable('invoices').filter(i => i.tenant_id === tenantId);
    const original = rows.find(i => i.id === `${tenantId}-b`);
    expect(original?.status).toBe('Cancelled');
    expect(original?.cancellation_reason).toBe('Facture extournée par un avoir dans Odoo');
    const avoir = rows.find(i => i.odoo_id === 43);
    expect(avoir).toMatchObject({ invoice_type: 'avoir', corrects_invoice_id: `${tenantId}-b`, total_amount: -120, invoice_number: 'RINV/2026/1' });
  });

  it('une annulation levée dans Odoo lève l\'annulation locale', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    fakeSupabaseAdmin.seed('settings', [odooSettings(tenantId)]);
    fakeSupabaseAdmin.seed('invoices', [{ id: `${tenantId}-c`, tenant_id: tenantId, odoo_id: 44, status: 'Cancelled', cancelled_at: '2026-12-01T00:00:00Z', cancelled_source: 'odoo' }]);
    mockOdoo([{ id: 44, name: 'INV/2026/44', move_type: 'out_invoice', state: 'posted', payment_state: 'not_paid', amount_total: 50, partner_id: false, reversed_entry_id: false }]);

    await request(app).post('/api/odoo/sync').set(authHeader(token));
    const row = fakeSupabaseAdmin.getTable('invoices').find(i => i.id === `${tenantId}-c`);
    expect(row?.status).toBe('Sent');
    expect(row?.cancelled_at).toBeNull();
    expect(fakeSupabaseAdmin.getTable('invoice_status_events').find(e => e.invoice_id === `${tenantId}-c`)?.kind).toBe('restored');
  });

  it('ne réécrit pas une facture annulée ; pousse l\'avoir émis comme out_refund lié et comptabilisé', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    fakeSupabaseAdmin.seed('settings', [odooSettings(tenantId)]);
    fakeSupabaseAdmin.seed('invoices', [
      { id: `${tenantId}-d`, tenant_id: tenantId, odoo_id: 45, status: 'Cancelled', invoice_number: 'INV/2026/45', amount: 100 },
      { id: `${tenantId}-av`, tenant_id: tenantId, status: 'Sent', invoice_type: 'avoir', corrects_invoice_id: `${tenantId}-d`, amount: -100, issue_date: '2026-12-18' },
    ]);
    fakeSupabaseAdmin.seed('invoice_items', [{ id: `${tenantId}-it`, tenant_id: tenantId, invoice_id: `${tenantId}-av`, description: 'Mission DET', quantity: 1, unit_price: -100 }]);
    const moves: any[] = [{ id: 45, name: 'INV/2026/45', move_type: 'out_invoice', state: 'cancel', payment_state: 'not_paid', partner_id: [7, 'Client'], reversed_entry_id: false }];
    const calls: any[] = [];
    mockOdoo(moves, { calls });

    const res = await request(app).post('/api/odoo/sync').set(authHeader(token));
    expect(res.status).toBe(200);
    expect(calls.some(c => c.method === 'write' && c.args[0]?.[0] === 45)).toBe(false);
    const refund = moves.find(m => m.move_type === 'out_refund');
    expect(refund).toMatchObject({ reversed_entry_id: 45, partner_id: 7, ref: `archioffice:${tenantId}-av`, state: 'posted' });
    expect(refund.invoice_line_ids[0][2]).toMatchObject({ price_unit: 100, tax_ids: [[6, 0, [9]]] });
    const avoir = fakeSupabaseAdmin.getTable('invoices').find(i => i.id === `${tenantId}-av`);
    expect(avoir?.odoo_id).toBe(refund.id);
    expect(avoir?.invoice_number).toBe(`RINV/2026/${refund.id}`);
  });
});

describe('POST /api/invoices/:id/cancel avec Odoo', () => {
  it('annule dans Odoo (retour en brouillon puis annulation) puis localement', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    fakeSupabaseAdmin.seed('settings', [odooSettings(tenantId)]);
    fakeSupabaseAdmin.seed('invoices', [{ id: `${tenantId}-e`, tenant_id: tenantId, odoo_id: 46, status: 'Sent', invoice_number: 'INV/2026/46' }]);
    const moves = [{ id: 46, state: 'posted', payment_state: 'not_paid' }];
    const calls: any[] = [];
    mockOdoo(moves, { calls });

    const res = await request(app).post(`/api/invoices/${tenantId}-e/cancel`).set(authHeader(token)).send({ reason: 'Erreur de taux' });
    expect(res.status).toBe(200);
    expect(res.body.remote_cancelled).toBe('Odoo');
    expect(calls.map(c => c.method).filter(m => m.startsWith('button_'))).toEqual(['button_draft', 'button_cancel']);
    expect(moves[0].state).toBe('cancel');
    const row = fakeSupabaseAdmin.getTable('invoices').find(i => i.id === `${tenantId}-e`);
    expect(row).toMatchObject({ status: 'Cancelled', cancelled_source: 'archioffice', cancellation_reason: 'Erreur de taux' });
  });

  it('si Odoo refuse, la pièce est recomptabilisée et rien ne change ici (502)', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    fakeSupabaseAdmin.seed('settings', [odooSettings(tenantId)]);
    fakeSupabaseAdmin.seed('invoices', [{ id: `${tenantId}-f`, tenant_id: tenantId, odoo_id: 47, status: 'Paid', invoice_number: 'INV/2026/47' }]);
    const moves = [{ id: 47, state: 'posted', payment_state: 'paid' }];
    mockOdoo(moves, { cancelFails: true });

    const res = await request(app).post(`/api/invoices/${tenantId}-f/cancel`).set(authHeader(token)).send({});
    expect(res.status).toBe(502);
    expect(res.body.code).toBe('ODOO_CANCEL_FAILED');
    expect(moves[0].state).toBe('posted');
    expect(fakeSupabaseAdmin.getTable('invoices').find(i => i.id === `${tenantId}-f`)?.status).toBe('Paid');
  });

  it('une facture liée à Odoo alors qu\'Odoo est déconnecté est refusée', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    fakeSupabaseAdmin.seed('settings', [{ tenant_id: tenantId }]);
    fakeSupabaseAdmin.seed('invoices', [{ id: `${tenantId}-g`, tenant_id: tenantId, odoo_id: 48, status: 'Sent' }]);
    const res = await request(app).post(`/api/invoices/${tenantId}-g/cancel`).set(authHeader(token)).send({});
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('ODOO_NOT_CONNECTED');
  });
});
