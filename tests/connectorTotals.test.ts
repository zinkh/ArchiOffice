// Montants échangés avec Zoho et Odoo (server/connectorTotals.ts).
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import axios from 'axios';
import { avecMontantsZoho, ecartTtc, lignesAvecTaxeZoho, lignesOdoo } from '../server/connectorTotals';
import { zohoInvoiceToLocalRow, zohoLineItems } from '../server/zohoSync';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';

let app: Express;
beforeAll(async () => { app = await getTestApp(); });
afterEach(() => { vi.restoreAllMocks(); });

describe('import depuis Zoho', () => {
  it('lit le HT et la TVA dans le détail quand la liste ne donne que le TTC', async () => {
    const complet = await avecMontantsZoho({ invoice_id: '1', total: 1200 }, async () => ({ sub_total: 1000, tax_total: 200, total: 1200 }));
    expect(zohoInvoiceToLocalRow(complet, 't')).toMatchObject({ amount: 1000, tax_amount: 200, total_amount: 1200 });
  });
  it('refuse l\'import plutôt que de prendre le TTC pour du HT', async () => {
    await expect(avecMontantsZoho({ total: 1200 }, async () => undefined)).rejects.toThrow('montant HT illisible');
  });
  it('déduit une remise globale, absente du sous-total de Zoho', () => {
    expect(zohoInvoiceToLocalRow({ sub_total: 1000, tax_total: 180, total: 1080 }, 't')).toMatchObject({ amount: 900, tax_amount: 180 });
  });

  const seedZoho = () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    fakeSupabaseAdmin.seed('settings', [{ tenant_id: tenantId, zoho_refresh_token: 'rt', zoho_client_id: 'c', zoho_client_secret: 's', zoho_org_id: 'o' }]);
    return { tenantId, token };
  };
  const mockGet = (detail: any) => vi.spyOn(axios, 'get').mockImplementation(async (url: string) => {
    if (url.endsWith('/invoices')) return { data: { invoices: [{ invoice_id: 'z9', invoice_number: 'F-9', status: 'sent', total: 1200 }] } } as any;
    if (url.endsWith('/invoices/z9')) return { data: { invoice: detail } } as any;
    if (url.endsWith('/settings/taxes')) return { data: { taxes: [{ tax_id: 'T20', tax_percentage: 20 }] } } as any;
    return { data: {} } as any;
  });

  it('synchro : montants justes avec le détail, erreur visible et aucune facture sans lui', async () => {
    vi.spyOn(axios, 'post').mockResolvedValue({ data: { access_token: 'tok', expires_in: 3600 } } as any);
    const a = seedZoho();
    mockGet({ sub_total: 1000, tax_total: 200, total: 1200 });
    await request(app).post('/api/zoho/sync').set(authHeader(a.token));
    expect(fakeSupabaseAdmin.getTable('invoices').find(i => i.tenant_id === a.tenantId)).toMatchObject({ amount: 1000, tax_amount: 200, total_amount: 1200 });

    const b = seedZoho();
    mockGet(null);
    const res = await request(app).post('/api/zoho/sync').set(authHeader(b.token));
    expect(res.body.errors.join(' ')).toContain('montant HT illisible');
    expect(fakeSupabaseAdmin.getTable('invoices').find(i => i.tenant_id === b.tenantId)).toBeUndefined();
  });

  it('synchro : envoie les lignes avec leur taxe et signale un total différent', async () => {
    const { tenantId, token } = seedZoho();
    fakeSupabaseAdmin.seed('invoices', [{ id: `${tenantId}-p`, tenant_id: tenantId, status: 'Draft', invoice_number: 'F-1', amount: 100, vat_rate: 20, zoho_invoice_id: null }]);
    mockGet({ sub_total: 1000, tax_total: 200, total: 1200 });
    let envoye: any;
    vi.spyOn(axios, 'post').mockImplementation(async (url: string, body: any) => {
      if (url.includes('/oauth/')) return { data: { access_token: 'tok', expires_in: 3600 } } as any;
      if (url.endsWith('/contacts')) return { data: { contact: { contact_id: 'c' } } } as any;
      if (url.endsWith('/items')) return { data: { item: { item_id: 'i' } } } as any;
      envoye = body;
      return { data: { invoice: { invoice_id: 'new', total: 100 } } } as any;
    });
    const res = await request(app).post('/api/zoho/sync').set(authHeader(token));
    expect(envoye.line_items[0]).toMatchObject({ rate: 100, tax_id: 'T20' });
    expect(res.body.errors.join(' ')).toContain('100,00 € TTC au lieu de 120,00 €');
  });
});

describe('envoi vers Zoho', () => {
  it('synchro : taxes illisibles, aucune facture créée hors TVA dans Zoho', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    fakeSupabaseAdmin.seed('settings', [{ tenant_id: tenantId, zoho_refresh_token: 'rt', zoho_client_id: 'c', zoho_client_secret: 's', zoho_org_id: 'o' }]);
    fakeSupabaseAdmin.seed('invoices', [{ id: `${tenantId}-t`, tenant_id: tenantId, status: 'Draft', invoice_number: 'F-2', amount: 2718.7, vat_rate: 20, zoho_invoice_id: null }]);
    vi.spyOn(axios, 'get').mockImplementation(async (url: string) => {
      if (url.endsWith('/settings/taxes')) throw Object.assign(new Error('401'), { response: { status: 401, data: { code: 57, message: 'You are not authorized to perform this operation' } } });
      return { data: {} } as any;
    });
    const post = vi.spyOn(axios, 'post').mockImplementation(async (url: string) => (
      url.includes('/oauth/') ? { data: { access_token: 'tok', expires_in: 3600 } } : { data: { contact: { contact_id: 'c' } } }) as any);
    const res = await request(app).post('/api/zoho/sync').set(authHeader(token));
    expect(res.body.errors.join(' ')).toContain('reconnectez Zoho');
    expect(post.mock.calls.some(([url]) => String(url).endsWith('/invoices'))).toBe(false);
    expect(fakeSupabaseAdmin.getTable('invoices').find(i => i.id === `${tenantId}-t`)?.zoho_invoice_id).toBeNull();
  });
  it('demande les droits de lire les taxes, de créer les articles et les avoirs', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    fakeSupabaseAdmin.seed('settings', [{ tenant_id: tenantId, zoho_client_id: 'c', zoho_client_secret: 's', zoho_org_id: 'o' }]);
    const res = await request(app).get('/api/zoho/auth').set(authHeader(token));
    const droits = new URL(res.body.url).searchParams.get('scope')!.split(',');
    expect(droits).toEqual(expect.arrayContaining(['settings.READ', 'settings.CREATE', 'creditnotes.READ', 'creditnotes.CREATE'].map(d => `ZohoInvoice.${d}`)));
  });
  it('prend le taux de la ligne, à défaut celui de la facture, et garde le taux zéro', () => {
    const lignes = zohoLineItems({ vat_rate: 10, items: [{ unit_price: 5 }, { unit_price: 5, vat_rate: 0 }, { unit_price: 5, quantity: 0 }] });
    expect(lignes.map(l => [l.quantity, l.rate, l.tax_percentage])).toEqual([[1, 5, 10], [1, 5, 0], [1, 0, 10]]);
  });
  it('désigne la taxe par son identifiant, refuse un taux inconnu de Zoho', () => {
    const taxes = [{ tax_id: 'a', tax_percentage: 20 }];
    expect(lignesAvecTaxeZoho([{ tax_percentage: 20 }, { tax_percentage: 0 }], taxes).map(l => l.tax_id)).toEqual(['a', undefined]);
    expect(() => lignesAvecTaxeZoho([{ tax_percentage: 10 }], taxes)).toThrow('Aucune taxe à 10 %');
    expect(() => lignesAvecTaxeZoho([{ tax_percentage: 10 }], null)).toThrow('reconnectez Zoho');
    expect(lignesAvecTaxeZoho([{ tax_percentage: 0 }], null)).toEqual([{ tax_percentage: 0 }]);
  });
  it('ne signale ni un total égal, ni un arrondi, ni un total inconnu', () => {
    for (const total of [120, 120.01, undefined]) expect(ecartTtc({ amount: 100, vat_rate: 20 }, total, 'Zoho')).toBeNull();
  });
});

describe('Odoo', () => {
  const rpc = vi.fn(async (_m: string, _f: string, args: any[]) =>
    (args[0][2][2] === 20 ? [{ id: 8, price_include: true }, { id: 9, price_include: false }] : []));
  it('envoie la TVA des lignes, prix positifs pour un avoir', async () => {
    const lignes = await lignesOdoo(rpc, { items: [{ description: 'A', quantity: 2, unit_price: -50, vat_rate: 20 }, { unit_price: -5, vat_rate: 0 }] }, { avoir: true });
    expect(lignes.map(l => [l[2].quantity, l[2].price_unit, l[2].tax_ids])).toEqual([[2, 50, [[6, 0, [9]]]], [1, 5, []]]);
  });
  it('refuse un taux sans taxe de vente dans Odoo', async () => {
    await expect(lignesOdoo(rpc, { amount: 10, vat_rate: 5.5 })).rejects.toThrow('Aucune taxe de vente à 5.5 %');
  });

  it('synchro : TVA locale gardée si Odoo n\'en a pas, devis lu en HT, zéro sans effet', async () => {
    const dns = (await import('dns/promises')).default;
    vi.spyOn(dns, 'lookup').mockResolvedValue([{ address: '93.184.216.34', family: 4 }] as any);
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    fakeSupabaseAdmin.seed('settings', [{ tenant_id: tenantId, odoo_url: 'https://odoo.example.test', odoo_db: 'd', odoo_username: 'u', odoo_api_key: 'k' }]);
    fakeSupabaseAdmin.seed('invoices', [{ id: `${tenantId}-o`, tenant_id: tenantId, odoo_id: 70, status: 'Sent', amount: 100, tax_amount: 20, total_amount: 120, vat_rate: 20 }]);
    fakeSupabaseAdmin.seed('proposals', [{ id: `${tenantId}-d`, tenant_id: tenantId, odoo_id: 80, amount: 700, client_id: 'cl' }]);
    vi.spyOn(axios, 'post').mockImplementation(async (_u: string, body: any) => {
      const { model, method } = body.params;
      if (method !== 'search_read') return { data: { result: true } } as any;
      if (model === 'account.move') return { data: { result: [{ id: 70, name: 'INV/70', move_type: 'out_invoice', state: 'posted', payment_state: 'not_paid', amount_untaxed: 100, amount_tax: 0, amount_total: 100 }] } } as any;
      if (model === 'sale.order') return { data: { result: [{ id: 80, name: 'S80', state: 'draft', amount_untaxed: 0 }, { id: 81, name: 'S81', state: 'draft', amount_untaxed: 1000, amount_total: 1200 }] } } as any;
      return { data: { result: [] } } as any;
    });
    const res = await request(app).post('/api/odoo/sync').set(authHeader(token));
    expect(JSON.stringify(res.body)).toContain('sans TVA dans Odoo');
    expect(fakeSupabaseAdmin.getTable('invoices').find(i => i.id === `${tenantId}-o`)).toMatchObject({ amount: 100, tax_amount: 20, total_amount: 120 });
    const devis = fakeSupabaseAdmin.getTable('proposals').filter(p => p.tenant_id === tenantId);
    expect(devis.find(p => p.odoo_id === 80)).toMatchObject({ amount: 700, client_id: 'cl' });
    expect(devis.find(p => p.odoo_id === 81)?.amount).toBe(1000);
  });
});
