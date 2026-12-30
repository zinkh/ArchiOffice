// TVA mensuelle : routes, encaissements datés et paiements lus dans Zoho
// (server/routes/tva.ts, server/encaissements.ts, supabase/migrate_tva_mensuelle.sql).
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import axios from 'axios';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';
import { aujourdhuiParis } from '../server/encaissements';

let app: Express;
beforeAll(async () => { app = await getTestApp(); });
afterEach(() => { vi.restoreAllMocks(); });

const facture = (tenantId: string, x: Record<string, any> = {}) => ({ id: `${tenantId}-f`, tenant_id: tenantId, invoice_number: 'FAC-1', status: 'Sent', issue_date: '2026-01-15', amount: 1000, tax_amount: 200, total_amount: 1200, vat_rate: 20, ...x });
function cabinet(role: any = 'admin') {
  const tenantId = makeTenant();
  const { token } = makeUser(tenantId, role);
  return { tenantId, auth: authHeader(token) };
}
const lire = async (auth: any) => (await request(app).get('/api/tva?annee=2026').set(auth)).body;
const mois = (vue: any, m: string) => vue.mois.find((x: any) => x.mois === m);

describe('Calcul par mois', () => {
  it('encaissement et achat donnent la TVA à verser du mois', async () => {
    const { tenantId, auth } = cabinet();
    fakeSupabaseAdmin.seed('invoices', [facture(tenantId, { status: 'Paid' })]);
    expect((await lire(auth)).alertes[0].motif).toBe('date_manquante');
    const p = await request(app).post('/api/tva/encaissements').set(auth).send({ invoice_id: `${tenantId}-f`, date_encaissement: '2026-02-03', montant_ttc: '1 200,00' });
    expect(p.status).toBe(201);
    const a = await request(app).post('/api/tva/achats').set(auth).send({ fournisseur: 'Papeterie', date_piece: '2026-02-10', montant_ht: 100, montant_tva: '20' });
    expect(a.status).toBe(201);
    const vue = await lire(auth);
    expect(vue.alertes).toEqual([]);
    expect(mois(vue, '2026-02').calcul).toMatchObject({ brute: 200, deductibleBiens: 20, aPayer: 180 });
  });

  it('un mois déclaré est figé, puis se rouvre', async () => {
    const { tenantId, auth } = cabinet();
    fakeSupabaseAdmin.seed('tva_achats', [{ id: `${tenantId}-a`, tenant_id: tenantId, date_piece: '2026-02-01', date_deduction: '2026-02-01', montant_ht: 500, montant_tva: 100, taux_deduction: 100, immobilisation: false, source: 'manuel' }]);
    const d = await request(app).post('/api/tva/declarations/2026-02').set(auth).send({ remboursement: 30, chiffres: { aPayer: 0 } });
    expect(d.status).toBe(201);
    expect(d.body.chiffres).toMatchObject({ credit: 100, creditReporte: 70 });
    expect((await request(app).post('/api/tva/declarations/2026-02').set(auth).send({})).status).toBe(409);
    await request(app).put(`/api/tva/achats/${tenantId}-a`).set(auth).send({ montant_tva: 150 });
    const vue = await lire(auth);
    expect(mois(vue, '2026-02').ecart).toBe(true);
    expect(mois(vue, '2026-03').calcul.creditAnterieur).toBe(70);
    expect((await request(app).delete('/api/tva/declarations/2026-02').set(auth)).status).toBe(200);
    expect(mois(await lire(auth), '2026-02').declaration).toBeNull();
  });

  it('refuse de déclarer le mois en cours et les saisies invalides', async () => {
    const { auth } = cabinet();
    expect((await request(app).post(`/api/tva/declarations/${aujourdhuiParis().slice(0, 7)}`).set(auth).send({})).status).toBe(409);
    for (const x of [{ date_piece: '2026-02-31' }, { montant_tva: 'abc' }, { montant_tva: '' }, { taux_deduction: 120 }]) {
      expect((await request(app).post('/api/tva/achats').set(auth).send({ date_piece: '2026-02-01', montant_ht: 1, montant_tva: 1, ...x })).status).toBe(400);
    }
  });
});

describe('Accès', () => {
  it('refuse un rôle limité, et les réglages à un non administrateur', async () => {
    expect((await request(app).get('/api/tva').set(cabinet('pm').auth)).status).toBe(403);
    const membre = await request(app).put('/api/tva/reglages').set(cabinet('member').auth).send({ regime: 'debits' });
    expect(membre.status).toBe(403);
    const { auth } = cabinet();
    expect((await request(app).put('/api/tva/reglages').set(auth).send({ regime: 'debits', mois_debut: '2026-05', credit_initial: '12,5' })).status).toBe(200);
    expect((await lire(auth)).reglages).toEqual({ regime: 'debits', mois_debut: '2026-05', credit_initial: 12.5 });
  });

  it('ne lit ni ne modifie rien d’un autre cabinet', async () => {
    const a = cabinet(); const b = cabinet();
    fakeSupabaseAdmin.seed('invoices', [facture(a.tenantId)]);
    fakeSupabaseAdmin.seed('tva_achats', [{ id: `${a.tenantId}-a`, tenant_id: a.tenantId, date_piece: '2026-02-01', date_deduction: '2026-02-01', montant_ht: 10, montant_tva: 2, taux_deduction: 100, immobilisation: false, source: 'manuel' }]);
    expect((await request(app).post('/api/tva/encaissements').set(b.auth).send({ invoice_id: `${a.tenantId}-f`, date_encaissement: '2026-02-01', montant_ttc: 10 })).status).toBe(400);
    expect((await request(app).put(`/api/tva/achats/${a.tenantId}-a`).set(b.auth).send({ montant_tva: 9 })).status).toBe(404);
    expect((await request(app).delete(`/api/tva/achats/${a.tenantId}-a`).set(b.auth)).status).toBe(404);
    expect(mois(await lire(b.auth), '2026-02')?.achats ?? []).toEqual([]);
  });

  it('dit que la migration manque au lieu d’afficher des zéros', async () => {
    const { auth } = cabinet();
    const from = fakeSupabaseAdmin.from.bind(fakeSupabaseAdmin);
    vi.spyOn(fakeSupabaseAdmin, 'from').mockImplementation(((t: string) => {
      if (t !== 'tva_reglages') return from(t);
      const q: any = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: null, error: { code: 'PGRST205', message: 'absente' } }) };
      return q;
    }) as any);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await request(app).get('/api/tva').set(auth);
    expect(res.status).toBe(503);
    expect(res.body.code).toBe('TVA_NOT_MIGRATED');
  });
});

describe('Encaissement suivi avec le statut', () => {
  it('« Payée » enregistre le solde du jour, le retour en arrière le retire', async () => {
    const { tenantId, auth } = cabinet();
    fakeSupabaseAdmin.seed('invoices', [facture(tenantId)]);
    const lignes = () => fakeSupabaseAdmin.getTable('invoice_payments').filter(p => p.tenant_id === tenantId);
    expect((await request(app).put(`/api/invoices/${tenantId}-f`).set(auth).send({ status: 'Paid' })).status).toBe(200);
    expect(lignes()).toMatchObject([{ montant_ttc: 1200, date_encaissement: aujourdhuiParis(), source: 'statut' }]);
    expect((await request(app).put(`/api/invoices/${tenantId}-f`).set(auth).send({ status: 'Sent' })).status).toBe(200);
    expect(lignes()).toEqual([]);
  });

  it('la synchronisation Zoho reprend la date et la TVA, sans doublon ni modification de la facture', async () => {
    const { tenantId, auth } = cabinet();
    fakeSupabaseAdmin.seed('settings', [{ tenant_id: tenantId, zoho_refresh_token: 'rt', zoho_client_id: 'cid', zoho_client_secret: 'sec', zoho_org_id: 'org' }]);
    fakeSupabaseAdmin.seed('invoices', [facture(tenantId, { status: 'Paid', zoho_invoice_id: 'z-1', amount: 1200, tax_amount: 0, total_amount: 1200, vat_rate: 0 })]);
    vi.spyOn(axios, 'post').mockResolvedValue({ data: { access_token: 'tok', expires_in: 3600 } } as any);
    const resume = { invoice_id: 'z-1', invoice_number: 'FAC-1', status: 'paid', total: 1200, balance: 0, date: '2026-01-15' };
    vi.spyOn(axios, 'get').mockImplementation(async (url: string, c: any) => {
      if (url.endsWith('/invoices')) return { data: { invoices: c?.params?.filter_by ? [] : [resume] } } as any;
      if (url.includes('/invoices/')) return { data: { invoice: { ...resume, tax_total: 200, payment_made: 1200, last_payment_date: '2026-03-04' } } } as any;
      return { data: {} } as any;
    });
    for (let i = 0; i < 2; i++) expect((await request(app).post('/api/zoho/sync').set(auth)).status).toBe(200);
    expect(fakeSupabaseAdmin.getTable('invoice_payments').filter(p => p.tenant_id === tenantId))
      .toMatchObject([{ montant_ttc: 1200, montant_tva: 200, date_encaissement: '2026-03-04', source: 'zoho' }]);
    expect(mois(await lire(auth), '2026-03').calcul.brute).toBe(200);
    expect(fakeSupabaseAdmin.getTable('invoices').find(f => f.id === `${tenantId}-f`)?.total_amount).toBe(1200);
  });
});
