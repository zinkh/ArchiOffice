// Zoho Expense : connexion et lecture des dépenses (server/routes/zohoExpense.ts).
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import axios from 'axios';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';
import { depenseVersAchat, tvaDepense } from '../server/routes/zohoExpense';

let app: Express;
beforeAll(async () => { app = await getTestApp(); });
afterEach(() => { vi.restoreAllMocks(); });

const depense = (id: string, x: Record<string, any> = {}) => ({ expense_id: id, date: '2026-02-10', merchant_name: 'Papeterie A', category_name: 'Fournitures', total: 120, total_without_tax: 100, currency_code: 'EUR', status: 'approved', ...x });

function cabinet(connecte = true) {
  const tenantId = makeTenant();
  const { token } = makeUser(tenantId, 'admin');
  fakeSupabaseAdmin.seed('settings', [{ tenant_id: tenantId, zoho_client_id: 'cid', zoho_client_secret: 'sec', zoho_org_id: 'org', zoho_refresh_token: 'rt-invoice' }]);
  fakeSupabaseAdmin.seed('tva_reglages', [{ tenant_id: tenantId, regime: 'encaissements', mois_debut: '2026-01', credit_initial: 0, zoho_expense_refresh_token: connecte ? 'rt-expense' : null }]);
  const achats = () => fakeSupabaseAdmin.getTable('tva_achats').filter(a => a.tenant_id === tenantId);
  const sync = () => request(app).post('/api/zoho-expense/sync').set(authHeader(token));
  return { tenantId, auth: authHeader(token), achats, sync };
}
function mockZoho(reponse: () => any, detail: Record<string, any> = {}) {
  vi.spyOn(axios, 'post').mockResolvedValue({ data: { access_token: 'tok', refresh_token: 'nouveau' } } as any);
  return vi.spyOn(axios, 'get').mockImplementation(async (url: string) => (url.endsWith('/expenses') ? { data: reponse() } : { data: { expense: detail } }) as any);
}

describe('Lecture d’une dépense', () => {
  it('déduit la TVA du TTC et du HT, à défaut des lignes', () => {
    expect(tvaDepense(depense('a'))).toBe(20);
    expect(tvaDepense({ total: 120, line_items: [{ tax_amount: 5 }, { tax_amount: 3 }] })).toBe(8);
    expect(tvaDepense({ total: 120 })).toBeNull();
  });

  it('écarte les dépenses personnelles ou rejetées, et la TVA étrangère', () => {
    expect(depenseVersAchat(depense('a', { is_personal: true }))).toBeNull();
    expect(depenseVersAchat(depense('a', { status: 'rejected' }))).toBeNull();
    expect(depenseVersAchat(depense('a', { currency_code: 'CHF', bcy_total: 130 }))).toMatchObject({ montant_ht: 130, montant_tva: 0 });
    expect(depenseVersAchat(depense('a', { category_name: 'Hôtel' }))?.taux_deduction).toBe(0);
  });
});

describe('Synchronisation', () => {
  it('ajoute, met à jour et retire sans doublon', async () => {
    const { achats, sync } = cabinet();
    let liste = [depense('e1'), depense('e2')];
    const get = mockZoho(() => ({ expenses: liste }));
    expect((await sync()).body).toMatchObject({ lues: 2, ajoutees: 2, sans_tva: 0 });
    expect(get.mock.calls[0][1]?.headers).toMatchObject({ 'X-com-zoho-expense-organizationid': 'org' });
    expect((await sync()).body).toMatchObject({ ajoutees: 0, modifiees: 0, retirees: 0 });
    liste = [depense('e1', { total: 240, total_without_tax: 200 })];
    expect((await sync()).body).toMatchObject({ modifiees: 1, retirees: 1 });
    expect(achats()).toMatchObject([{ external_id: 'e1', montant_tva: 40, date_deduction: '2026-02-10' }]);
  });

  it('garde une ligne corrigée à la main et reporte une pièce tardive au premier mois ouvert', async () => {
    const { tenantId, auth, achats, sync } = cabinet();
    fakeSupabaseAdmin.seed('tva_declarations', [{ id: `${tenantId}-d`, tenant_id: tenantId, mois: '2026-02', chiffres: {} }]);
    let total = 120;
    mockZoho(() => ({ expenses: [depense('e1', { total })] }));
    await sync();
    expect(achats()[0].date_deduction).toBe('2026-03-01');
    expect((await request(app).put(`/api/tva/achats/${achats()[0].id}`).set(auth).send({ taux_deduction: 50 })).status).toBe(200);
    total = 150;
    await sync();
    expect(achats()).toMatchObject([{ montant_tva: 20, taux_deduction: 50 }]);
    expect((await request(app).delete(`/api/tva/achats/${achats()[0].id}`).set(auth)).status).toBe(409);
  });

  it('lit le détail quand la liste ne donne pas la TVA', async () => {
    const { achats, sync } = cabinet();
    mockZoho(() => ({ expenses: [depense('e1', { total_without_tax: undefined })] }), { line_items: [{ tax_amount: 20 }] });
    await sync();
    expect(achats()[0].montant_tva).toBe(20);
  });

  it('ne retire rien si Zoho répond de travers', async () => {
    const { achats, sync } = cabinet();
    let reponse: any = { expenses: [depense('e1')] };
    mockZoho(() => reponse);
    await sync();
    reponse = { message: 'ok' };
    expect((await sync()).status).toBe(502);
    expect(achats()).toHaveLength(1);
  });
});

describe('Connexion', () => {
  it('demande la lecture seule et range le jeton à part de celui de Zoho Invoice', async () => {
    const { tenantId, auth, sync } = cabinet(false);
    expect((await sync()).status).toBe(400);
    const { body } = await request(app).get('/api/zoho-expense/auth').set(auth);
    const url = new URL(body.url);
    expect(url.searchParams.get('scope')).toBe('ZohoExpense.expense.READ');
    mockZoho(() => ({}));
    const retour = await request(app).get('/api/zoho/callback').query({ code: 'c', state: url.searchParams.get('state') });
    expect(retour.status).toBe(302);
    expect(retour.headers.location).toContain('/invoices/tva?zoho_connected=1');
    expect(fakeSupabaseAdmin.getTable('tva_reglages').find(r => r.tenant_id === tenantId)?.zoho_expense_refresh_token).toBeTruthy();
    expect(fakeSupabaseAdmin.getTable('settings').find(r => r.tenant_id === tenantId)?.zoho_refresh_token).toBe('rt-invoice');
    // Le jeton ne sort jamais vers le navigateur.
    expect(JSON.stringify((await request(app).get('/api/tva').set(auth)).body)).not.toContain('nouveau');
  });
});
