// Les montants d'une facture sont calculés par le serveur, jamais recopiés du navigateur.
import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';

let app: Express;
beforeAll(async () => { app = await getTestApp(); });

const setup = () => { const tenantId = makeTenant(); return { tenantId, h: authHeader(makeUser(tenantId, 'admin').token) }; };
const facture = (tenantId: string, extra: object = {}) => {
  const row = { id: `${tenantId}-i`, tenant_id: tenantId, status: 'Draft', amount: 100, tax_amount: 20, total_amount: 120, vat_rate: 20, created_at: '2026-10-01T00:00:00Z', ...extra };
  fakeSupabaseAdmin.seed('invoices', [row]);
  return row.id;
};
const lignes = (tenantId: string, id: string, prix: number[]) => fakeSupabaseAdmin.seed('invoice_items',
  prix.map((unit_price, i) => ({ id: `${id}-${i}`, invoice_id: id, tenant_id: tenantId, description: `L${i}`, quantity: 1, unit_price, vat_rate: 20 })));
const enBase = (table: string, cle: string, id: string) => fakeSupabaseAdmin.getTable(table).filter((r: any) => r[cle] === id) as any[];

describe('POST /api/invoices : montants', () => {
  it('calcule TVA et TTC quand seul le HT est envoyé', async () => {
    const { h } = setup();
    const res = await request(app).post('/api/invoices').set(h).send({ amount: 1333.44 });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ amount: 1333.44, tax_amount: 266.69, total_amount: 1600.13 });
  });
  it('conserve une TVA à 0 %', async () => {
    const { h } = setup();
    const res = await request(app).post('/api/invoices').set(h).send({ amount: 500, vat_rate: 0 });
    expect(res.body).toMatchObject({ vat_rate: 0, tax_amount: 0, total_amount: 500 });
  });
  it('refuse des totaux incohérents, sans rien créer', async () => {
    const { tenantId, h } = setup();
    const res = await request(app).post('/api/invoices').set(h).send({ amount: 100, total_amount: 500 });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('INVOICE_TOTAL_MISMATCH');
    expect(enBase('invoices', 'tenant_id', tenantId)).toHaveLength(0);
  });
});

describe('PUT /api/invoices/:id : montants', () => {
  it('recalcule tout quand le montant d\'un brouillon change', async () => {
    const { tenantId, h } = setup();
    const id = facture(tenantId); lignes(tenantId, id, [100]);
    const res = await request(app).put(`/api/invoices/${id}`).set(h).send({ amount: 250, tax_amount: 20, total_amount: 120 });
    expect(res.status).toBe(200);
    expect(enBase('invoices', 'id', id)[0]).toMatchObject({ amount: 250, tax_amount: 50, total_amount: 300 });
    expect(enBase('invoice_items', 'invoice_id', id)).toMatchObject([{ unit_price: 250, description: 'L0' }]);
  });
  it('refuse le nouveau montant d\'un brouillon à plusieurs lignes', async () => {
    const { tenantId, h } = setup();
    const id = facture(tenantId); lignes(tenantId, id, [60, 40]);
    expect((await request(app).put(`/api/invoices/${id}`).set(h).send({ amount: 250 })).status).toBe(409);
    expect(enBase('invoices', 'id', id)[0].amount).toBe(100);
  });
  it('complète la TVA et le TTC au moment d\'émettre', async () => {
    const { tenantId, h } = setup();
    const id = facture(tenantId, { tax_amount: 0, total_amount: 0 });
    expect((await request(app).put(`/api/invoices/${id}`).set(h).send({ status: 'Sent' })).status).toBe(200);
    expect(enBase('invoices', 'id', id)[0]).toMatchObject({ status: 'Sent', tax_amount: 20, total_amount: 120 });
  });
  it('refuse d\'émettre une facture dont les lignes contredisent le montant', async () => {
    const { tenantId, h } = setup();
    const id = facture(tenantId); lignes(tenantId, id, [80]);
    const res = await request(app).put(`/api/invoices/${id}`).set(h).send({ status: 'Sent' });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('INVOICE_LINES_MISMATCH');
    expect(enBase('invoices', 'id', id)[0].status).toBe('Draft');
  });
  it('gèle les lignes d\'une facture émise, mais laisse passer les mêmes lignes', async () => {
    const { tenantId, h } = setup();
    const id = facture(tenantId, { status: 'Sent' }); lignes(tenantId, id, [100]);
    const item = { description: 'L0', quantity: 1, unit_price: 100, vat_rate: 20 };
    expect((await request(app).put(`/api/invoices/${id}`).set(h).send({ items: [{ ...item, unit_price: 90 }] })).status).toBe(409);
    expect(enBase('invoice_items', 'invoice_id', id)[0].unit_price).toBe(100);
    expect((await request(app).put(`/api/invoices/${id}`).set(h).send({ items: [item], status: 'Paid' })).status).toBe(200);
  });
  it('ne recalcule pas une facture déjà émise', async () => {
    const { tenantId, h } = setup();
    const id = facture(tenantId, { status: 'Sent', tax_amount: 0, total_amount: 0 });
    expect((await request(app).put(`/api/invoices/${id}`).set(h).send({ status: 'Paid' })).status).toBe(200);
    expect(enBase('invoices', 'id', id)[0]).toMatchObject({ status: 'Paid', tax_amount: 0, total_amount: 0 });
  });
  it('ne touche pas aux lignes de la facture d\'un autre cabinet', async () => {
    const { h } = setup();
    const autre = makeTenant();
    const id = facture(autre); lignes(autre, id, [100]);
    await request(app).put(`/api/invoices/${id}`).set(h).send({ items: [{ quantity: 1, unit_price: 1, vat_rate: 20 }] });
    expect(enBase('invoice_items', 'invoice_id', id)).toMatchObject([{ unit_price: 100 }]);
  });
});

describe('avoir', () => {
  it('reprend une remise avec son signe : la somme des lignes est l\'opposé exact', async () => {
    const { tenantId, h } = setup();
    const id = facture(tenantId, { status: 'Sent', amount: 90, tax_amount: 18, total_amount: 108 }); lignes(tenantId, id, [100, -10]);
    const res = await request(app).post(`/api/invoices/${id}/avoir`).set(h).send({});
    expect(res.status).toBe(201);
    expect(enBase('invoice_items', 'invoice_id', res.body.id).map(l => l.unit_price).sort()).toEqual([-100, 10]);
    expect(res.body).toMatchObject({ amount: -90, total_amount: -108 });
  });
});
