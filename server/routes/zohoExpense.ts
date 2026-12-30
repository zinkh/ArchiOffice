// Zoho Expense : lecture des dépenses pour la TVA déductible (table tva_achats).
//
// Lecture seule. Même application OAuth que Zoho Invoice (Client ID, Secret, centre
// de données dans Paramètres), mais un jeton À PART : chaque consentement Zoho ne
// porte que les droits demandés, un jeton partagé ferait perdre ceux de l'autre
// connexion. Le retour passe par /api/zoho/callback, URL déjà enregistrée dans la
// console Zoho du cabinet : rien à y ajouter (zohoInvoice.ts délègue ici d'après
// `returnTo`).
// Référence : https://www.zoho.com/expense/api/v1/expenses/
import type { Express } from 'express';
import axios from 'axios';
import { createOAuthState } from '../oauthState';
import { decryptSecretMaybe, encryptSecret } from '../secretsCrypto';
import { fetchAllRows } from '../paginatedRead';
import { aujourdhuiParis } from '../encaissements';
import { isRateLimited, zohoDate, ZOHO_MAX_PULL_PAGES, ZOHO_PAGE_SIZE, ZOHO_TIMEOUT_MS } from '../zohoSync';
import { arrondiCentime } from '../../src/lib/invoiceTotals';
import { ajouterMois, deductionProposee, premierMoisOuvert } from '../../src/lib/tvaMensuelle';
import { contexteTva, Refus, repondreErreur, type RouteDeps } from './tva';

type Row = Record<string, any>;

export const RETOUR_ZOHO_EXPENSE = 'zoho_expense';
export const ECRAN_TVA = '/invoices/tva';
const DROITS = 'ZohoExpense.expense.READ';
/** Sans premier mois réglé, on remonte d'un an. */
const MOIS_LUS = 12;
/** Détails lus par synchronisation quand la liste ne donne pas le HT (100 appels par minute chez Zoho). */
const MAX_DETAILS = 60;

const nombre = (v: unknown): number | null => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

/** TVA d'une dépense : TTC moins HT, à défaut la somme de ses lignes ; null si rien ne la donne. */
export function tvaDepense(d: Row): number | null {
  const total = nombre(d.total);
  const ht = nombre(d.total_without_tax);
  if (total !== null && ht !== null) return arrondiCentime(total - ht);
  const directe = nombre(d.tax_amount) ?? nombre(d.tax_total);
  if (directe !== null) return arrondiCentime(directe);
  const lignes = (Array.isArray(d.line_items) ? d.line_items : []).map((l: Row) => nombre(l.tax_amount));
  return lignes.length && lignes.every((n: number | null) => n !== null) ? arrondiCentime(lignes.reduce((s: number, n: number) => s + n, 0)) : null;
}

/** Ligne d'achat d'une dépense Zoho ; null si elle ne concerne pas l'agence (personnelle, rejetée, sans date). */
export function depenseVersAchat(d: Row): Row | null {
  const date = zohoDate(d.date);
  if (!d.expense_id || !date || d.is_personal === true || String(d.status || '').toLowerCase() === 'rejected') return null;
  // TVA étrangère : elle ne se déduit pas sur la déclaration française.
  const euros = !d.currency_code || d.currency_code === 'EUR';
  const total = euros ? nombre(d.total) ?? 0 : nombre(d.bcy_total) ?? 0;
  const tva = euros ? tvaDepense(d) ?? 0 : 0;
  const categorie = String(d.category_name || '').trim() || null;
  return {
    external_id: String(d.expense_id), date_piece: date,
    fournisseur: String(d.merchant_name || '').trim().slice(0, 300) || null,
    libelle: String(d.description || d.reference_number || '').trim().slice(0, 300) || null,
    categorie, montant_ht: arrondiCentime(total - tva), montant_tva: tva, taux_deduction: deductionProposee(categorie),
  };
}

const CHAMPS = ['date_piece', 'fournisseur', 'libelle', 'categorie', 'montant_ht', 'montant_tva'] as const;
const identique = (a: Row, b: Row) => CHAMPS.every(k => (typeof b[k] === 'number' ? Number(a[k]) === b[k] : (a[k] ?? null) === (b[k] ?? null)));

/** Enregistre le jeton au retour de Zoho (appelé par /api/zoho/callback). */
export async function enregistrerJetonZohoExpense(supabaseAdmin: any, tenantId: string, refreshToken: string): Promise<void> {
  const { error } = await supabaseAdmin.from('tva_reglages').upsert({
    tenant_id: tenantId, zoho_expense_refresh_token: encryptSecret(refreshToken), updated_at: new Date().toISOString(),
  }, { onConflict: 'tenant_id' });
  if (error) throw error;
}

export function registerZohoExpenseRoutes(app: Express, deps: RouteDeps & { getZohoRedirectUri: (req: any) => string }) {
  const { supabaseAdmin, requireTenantAdmin, getUserName, logActivity, getZohoRedirectUri } = deps;

  async function identifiants(tenantId: string): Promise<Row> {
    const { data } = await supabaseAdmin.from('settings').select('zoho_client_id, zoho_client_secret, zoho_org_id, zoho_data_center').eq('tenant_id', tenantId).maybeSingle();
    if (!data?.zoho_client_id || !data?.zoho_client_secret) throw new Refus(400, "Enregistrez d'abord le Client ID et le Secret Zoho dans Paramètres > Intégrations > Zoho Invoice.");
    return data;
  }

  app.get('/api/zoho-expense/auth', async (req: any, res: any) => {
    try {
      const tenantId = await requireTenantAdmin(req.user.id);
      const s = await identifiants(tenantId);
      const url = new URL(`https://accounts.zoho.${s.zoho_data_center || 'com'}/oauth/v2/auth`);
      url.searchParams.set('client_id', s.zoho_client_id);
      url.searchParams.set('response_type', 'code');
      url.searchParams.set('redirect_uri', getZohoRedirectUri(req));
      url.searchParams.set('scope', DROITS);
      url.searchParams.set('access_type', 'offline');
      url.searchParams.set('prompt', 'consent');
      url.searchParams.set('state', await createOAuthState(tenantId, undefined, RETOUR_ZOHO_EXPENSE));
      res.json({ url: url.toString() });
    } catch (e) { repondreErreur(res, e, 'zoho-expense auth'); }
  });

  app.delete('/api/zoho-expense/disconnect', async (req: any, res: any) => {
    try {
      const tenantId = await requireTenantAdmin(req.user.id);
      const { error } = await supabaseAdmin.from('tva_reglages').update({ zoho_expense_refresh_token: null }).eq('tenant_id', tenantId);
      if (error) throw error;
      res.json({ success: true });
    } catch (e) { repondreErreur(res, e, 'zoho-expense disconnect'); }
  });

  async function jeton(s: Row, chiffre: string): Promise<string> {
    const params = new URLSearchParams({ refresh_token: decryptSecretMaybe(chiffre), client_id: s.zoho_client_id, client_secret: s.zoho_client_secret, grant_type: 'refresh_token' });
    const resp = await axios.post(`https://accounts.zoho.${s.zoho_data_center || 'com'}/oauth/v2/token`, params.toString(),
      { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, timeout: ZOHO_TIMEOUT_MS });
    if (!resp.data?.access_token) throw new Refus(502, `Zoho a refusé la connexion${resp.data?.error ? ` (${resp.data.error})` : ''}. Reconnectez Zoho Expense.`);
    return resp.data.access_token;
  }

  app.post('/api/zoho-expense/sync', async (req: any, res: any) => {
    try {
      const tenantId = await contexteTva(deps, req);
      const { data: r, error: regErr } = await supabaseAdmin.from('tva_reglages').select('*').eq('tenant_id', tenantId).maybeSingle();
      if (regErr) throw regErr;
      if (!r?.zoho_expense_refresh_token) throw new Refus(400, "Zoho Expense n'est pas connecté.");
      const s = await identifiants(tenantId);
      const headers = {
        Authorization: `Zoho-oauthtoken ${await jeton(s, r.zoho_expense_refresh_token)}`,
        'X-com-zoho-expense-organizationid': r.zoho_expense_org_id || s.zoho_org_id,
      };
      const api = `https://www.zohoapis.${s.zoho_data_center || 'com'}/expense/v1`;
      const lire = async (chemin: string, params?: Row) => {
        try {
          return (await axios.get(`${api}${chemin}`, { headers, params, timeout: ZOHO_TIMEOUT_MS })).data;
        } catch (err: any) {
          if (isRateLimited(err.response?.status, err.response?.data)) throw new Refus(429, 'Limite de requêtes Zoho atteinte. Relancez la synchronisation dans quelques minutes.');
          throw new Refus(502, `Zoho Expense : ${err.response?.data?.message || err.message}`);
        }
      };

      const debut = `${r.mois_debut || ajouterMois(aujourdhuiParis().slice(0, 7), -MOIS_LUS)}-01`;
      const depenses: Row[] = [];
      let complet = false;
      for (let page = 1; page <= ZOHO_MAX_PULL_PAGES; page++) {
        const data = await lire('/expenses', { page, per_page: ZOHO_PAGE_SIZE, date_start: debut });
        // Une réponse sans liste n'est pas « aucune dépense » : elle effacerait les lignes déjà lues.
        if (!Array.isArray(data?.expenses)) throw new Refus(502, 'Réponse inattendue de Zoho Expense, rien n\'a été modifié.');
        depenses.push(...data.expenses);
        if (!data.page_context?.has_more_page) { complet = true; break; }
      }

      const [existants, declarations] = await Promise.all([
        fetchAllRows(() => supabaseAdmin.from('tva_achats').select('*').eq('tenant_id', tenantId).eq('source', 'zoho_expense').order('id')),
        fetchAllRows(() => supabaseAdmin.from('tva_declarations').select('id, mois').eq('tenant_id', tenantId).order('id')),
      ]);
      const parId = new Map(existants.map(e => [e.external_id, e]));
      const declares = new Set<string>(declarations.map(d => d.mois));
      const bilan = { lues: depenses.length, ajoutees: 0, modifiees: 0, retirees: 0, sans_tva: 0, a_relire: 0 };
      let details = 0;

      for (const brute of depenses) {
        const existant = parId.get(String(brute.expense_id));
        if (existant?.modifie) continue;
        let depense = brute;
        if (tvaDepense(brute) === null) {
          if (details >= MAX_DETAILS) { bilan.a_relire++; continue; }
          details++;
          const detail = await lire(`/expenses/${encodeURIComponent(brute.expense_id)}`);
          depense = { ...brute, ...(detail?.expense || {}) };
        }
        const achat = depenseVersAchat(depense);
        if (!achat) continue;
        if (!achat.montant_tva) bilan.sans_tva++;
        if (existant) {
          if (identique(existant, achat)) continue;
          // Un mois déjà déclaré garde sa date de déduction ; l'écart est signalé à l'écran.
          const garderDate = declares.has(String(existant.date_deduction).slice(0, 7)) || existant.date_piece === achat.date_piece;
          const { taux_deduction, ...champs } = achat;
          const { error } = await supabaseAdmin.from('tva_achats').update({
            ...champs, ...(existant.categorie !== achat.categorie ? { taux_deduction } : {}), ...(garderDate ? {} : { date_deduction: achat.date_piece }),
          }).eq('id', existant.id).eq('tenant_id', tenantId);
          if (error) throw error;
          bilan.modifiees++;
          continue;
        }
        // Pièce arrivée après la déclaration de son mois : elle se déduit sur le premier mois ouvert.
        const moisPiece = achat.date_piece.slice(0, 7);
        const ouvert = premierMoisOuvert(moisPiece, declares);
        const { error } = await supabaseAdmin.from('tva_achats').upsert({
          ...achat, tenant_id: tenantId, source: 'zoho_expense', date_deduction: ouvert === moisPiece ? achat.date_piece : `${ouvert}-01`,
        }, { onConflict: 'tenant_id,source,external_id' });
        if (error) throw error;
        bilan.ajoutees++;
      }

      // Dépense supprimée, rejetée ou rendue personnelle dans Zoho : retirée ici, sauf
      // si elle a été corrigée à la main ou si son mois est déclaré.
      if (complet) {
        const gardees = new Set(depenses.filter(d => depenseVersAchat(d)).map(d => String(d.expense_id)));
        const aRetirer = existants.filter(e => !gardees.has(e.external_id) && !e.modifie && e.date_piece >= debut && !declares.has(String(e.date_deduction).slice(0, 7)));
        for (const e of aRetirer) {
          const { error } = await supabaseAdmin.from('tva_achats').delete().eq('id', e.id).eq('tenant_id', tenantId);
          if (error) throw error;
          bilan.retirees++;
        }
      }
      const { error: majErr } = await supabaseAdmin.from('tva_reglages').update({ zoho_expense_synced_at: new Date().toISOString() }).eq('tenant_id', tenantId);
      if (majErr) throw majErr;
      const nom = await getUserName(tenantId, req.user.id, req.user.email);
      logActivity(tenantId, req.user.id, nom, `Synchronisation Zoho Expense (${bilan.ajoutees} ajoutée(s), ${bilan.modifiees} modifiée(s))`, '', tenantId, 'integration', 'Intégrations');
      res.json(bilan);
    } catch (e) { repondreErreur(res, e, 'zoho-expense sync'); }
  });
}
