// Annulation d'une facture, avoir, facture rectificative et historique.
//
// Une facture émise ne se supprime pas (numérotation continue, Factur-X /
// EN 16931) : elle s'annule. L'annulation se fait dans ArchiOffice OU dans
// le connecteur comptable (Zoho, Odoo), et chaque côté reflète l'autre :
//   - Zoho / Odoo -> ArchiOffice : la synchro traduit « void » (Zoho),
//     `state = cancel` ou une extourne complète (Odoo) en 'Cancelled'
//     (applyRemoteStatusToLocal, server/invoiceStatusEvents.ts) ;
//   - ArchiOffice -> Zoho / Odoo : POST /api/invoices/:id/cancel annule
//     d'abord la facture chez le connecteur, et ne touche à rien localement
//     s'il refuse.
// Une facture annulée se rectifie par un avoir (montants négatifs, mention de
// la facture d'origine) et, si besoin, par une facture rectificative (copie en
// brouillon, « annule et remplace la facture N° … »). Voir
// supabase/migrate_invoice_cancellation.sql et .claude/rules/facturation.md.
import type { Express } from 'express';
import { ensureCanWriteInvoices, getCallerRole, visibleProjectIds } from '../invoiceAccess';
import { getActiveAccountingProvider } from '../invoiceAccountingSync';
import { loadInvoiceChain, recordInvoiceStatusEvent } from '../invoiceStatusEvents';
import { voidZohoInvoice } from './zohoInvoice';
import { voidZohoBooksInvoice } from './zohoBooks';
import { montantTtc } from '../../src/lib/invoiceTotals';
import { cancelOdooInvoice, openOdooRpc } from './odoo';

export interface RouteDeps {
  supabaseAdmin: any;
  getTenantId: (userId: string) => Promise<string>;
  getUserName: (tenantId: string, userId: string, email?: string) => Promise<string>;
  logActivity: (tenantId: string, userId: string, userName: string, action: string, target: string, targetId: string, targetType: string, category: string) => void;
  captureWithContext: (error: any, context: Record<string, any>) => void;
  getNextDocNumber: (tenantId: string, settingCol: string, countTable: string, defaultPrefix: string) => Promise<string>;
}

const MAX_REASON = 500;

/** Le produit Zoho qui porte `zoho_invoice_id` pour ce cabinet, ou null si aucun n'est connecté. */
export async function zohoProductForTenant(supabaseAdmin: any, tenantId: string): Promise<'zoho_invoice' | 'zoho_books' | null> {
  const { data } = await supabaseAdmin.from('settings')
    .select('accounting_sync_provider, zoho_refresh_token, zoho_books_refresh_token')
    .eq('tenant_id', tenantId).maybeSingle();
  const s = data as any;
  if (s?.accounting_sync_provider === 'zoho_books' && s?.zoho_books_refresh_token) return 'zoho_books';
  if (s?.zoho_refresh_token) return 'zoho_invoice';
  if (s?.zoho_books_refresh_token) return 'zoho_books';
  return null;
}

function cleanReason(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const value = raw.trim().slice(0, MAX_REASON);
  return value || null;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function registerInvoiceCancellationRoutes(app: Express, deps: RouteDeps) {
  const { supabaseAdmin, getTenantId, getUserName, logActivity, captureWithContext, getNextDocNumber } = deps;

  async function loadInvoice(tenantId: string, id: string) {
    const { data } = await supabaseAdmin.from('invoices').select('*')
      .eq('id', id).eq('tenant_id', tenantId).maybeSingle();
    if (!data) return null;
    const { data: items } = await supabaseAdmin.from('invoice_items').select('*')
      .eq('invoice_id', id).eq('tenant_id', tenantId);
    return { ...(data as any), invoice_items: items || [] };
  }

  async function nextNumber(tenantId: string, kind: 'avoir' | 'facture'): Promise<string | null> {
    // En mode synchronisé, le connecteur numérote : rien d'inventé localement.
    if ((await getActiveAccountingProvider(supabaseAdmin, tenantId)) !== 'none') return null;
    return kind === 'avoir'
      ? getNextDocNumber(tenantId, 'num_prefix_avoir', 'invoices', 'AV')
      : getNextDocNumber(tenantId, 'num_prefix_facture', 'invoices', 'FAC');
  }

  // `sign` = -1 (avoir) inverse chaque ligne : une remise, négative sur la
  // facture, devient positive sur l'avoir, et la somme reste l'opposé exact.
  async function copyItems(tenantId: string, invoiceId: string, items: any[], sign: 1 | -1) {
    if (!items?.length) return;
    const rows = items.map((it: any) => ({
      id: crypto.randomUUID(), invoice_id: invoiceId, tenant_id: tenantId, description: it.description,
      quantity: it.quantity, unit_price: round2(sign * (Number(it.unit_price) || 0)), vat_rate: it.vat_rate,
    }));
    const { error } = await supabaseAdmin.from('invoice_items').insert(rows);
    if (error) throw error;
  }

  // POST /api/invoices/:id/cancel { reason? } — annule une facture émise, dans
  // Zoho d'abord quand elle y est liée.
  app.post('/api/invoices/:id/cancel', async (req: any, res: any) => {
    let tenantId: string | undefined;
    try {
      tenantId = await getTenantId(req.user.id);
      if (!(await ensureCanWriteInvoices(supabaseAdmin, tenantId, req.user.id, res))) return;
      const inv = await loadInvoice(tenantId, req.params.id);
      if (!inv) return res.status(404).json({ error: 'Facture introuvable.' });
      if (inv.status === 'Cancelled') return res.status(409).json({ error: 'Cette facture est déjà annulée.', code: 'ALREADY_CANCELLED' });
      if (inv.invoice_type === 'avoir') return res.status(409).json({ error: "Un avoir ne s'annule pas : émettez une nouvelle facture si besoin." });
      if (!inv.status || inv.status === 'Draft') {
        return res.status(409).json({ error: "Un brouillon n'a pas été émis : supprimez-le plutôt que de l'annuler.", code: 'DRAFT_NOT_CANCELLABLE' });
      }
      const reason = cleanReason(req.body?.reason);

      // Zoho d'abord : si Zoho refuse, rien ne change ici, et les deux côtés
      // restent d'accord. Une facture déjà introuvable chez Zoho (supprimée
      // là-bas) s'annule seulement ici.
      let source: 'archioffice' = 'archioffice';
      let zohoDone: 'zoho_invoice' | 'zoho_books' | null = null;
      if (inv.zoho_invoice_id && !inv.accounting_deleted_at) {
        const product = await zohoProductForTenant(supabaseAdmin, tenantId);
        if (!product) {
          return res.status(409).json({
            error: "Cette facture est liée à Zoho, qui n'est plus connecté. Reconnectez Zoho dans les Paramètres pour que l'annulation y soit aussi faite.",
            code: 'ZOHO_NOT_CONNECTED',
          });
        }
        try {
          if (product === 'zoho_books') await voidZohoBooksInvoice(supabaseAdmin, tenantId, inv.zoho_invoice_id, reason);
          else await voidZohoInvoice(supabaseAdmin, tenantId, inv.zoho_invoice_id, reason);
          zohoDone = product;
        } catch (err: any) {
          return res.status(502).json({
            error: `Zoho a refusé l'annulation : ${err.message}. La facture n'a pas été modifiée.`,
            code: 'ZOHO_VOID_FAILED',
          });
        }
      }

      // Odoo, même règle : annulée là-bas d'abord (retour en brouillon puis
      // annulation), sinon rien ne change ici.
      let odooDone = false;
      if (inv.odoo_id) {
        const rpc = await openOdooRpc(supabaseAdmin, tenantId).catch(() => null);
        if (!rpc) {
          return res.status(409).json({
            error: "Cette facture est liée à Odoo, qui n'est plus connecté. Reconnectez Odoo dans les Paramètres pour que l'annulation y soit aussi faite.",
            code: 'ODOO_NOT_CONNECTED',
          });
        }
        try {
          odooDone = (await cancelOdooInvoice(rpc, Number(inv.odoo_id))) !== 'missing';
        } catch (err: any) {
          return res.status(502).json({
            error: `Odoo a refusé l'annulation : ${err.message}. La facture n'a pas été modifiée. Une facture déjà réglée doit d'abord être délettrée dans Odoo.`,
            code: 'ODOO_CANCEL_FAILED',
          });
        }
      }
      const remote = zohoDone ? 'Zoho' : odooDone ? 'Odoo' : null;

      const now = new Date().toISOString();
      const { error } = await supabaseAdmin.from('invoices').update({
        status: 'Cancelled', cancelled_at: now, cancelled_source: source, cancellation_reason: reason,
      }).eq('id', inv.id).eq('tenant_id', tenantId);
      if (error) throw error;

      await recordInvoiceStatusEvent(supabaseAdmin, tenantId, {
        invoiceId: inv.id, fromStatus: inv.status, toStatus: 'Cancelled', source, kind: 'cancelled',
        userId: req.user.id, occurredAt: now,
        detail: [remote ? `Annulée dans ArchiOffice et dans ${remote}` : 'Annulée dans ArchiOffice', reason].filter(Boolean).join(' : '),
      });
      const userName = await getUserName(tenantId, req.user.id, req.user.email);
      logActivity(tenantId, req.user.id, userName, `Annulation de la facture N° ${inv.invoice_number || inv.id.slice(0, 8)}${remote ? ` (aussi dans ${remote})` : ''}`, reason || '', inv.id, 'invoice', 'Factures');

      res.json({ ...(await loadInvoice(tenantId, inv.id)), zoho_voided: !!zohoDone, odoo_cancelled: odooDone, remote_cancelled: remote });
    } catch (error: any) {
      captureWithContext(error, { route: 'POST /api/invoices/:id/cancel', tenantId, userId: req.user?.id });
      res.status(500).json({ error: "Annulation de la facture impossible : " + error.message });
    }
  });

  // POST /api/invoices/:id/avoir { reason? } — avoir (brouillon) du montant
  // total de la facture, montants négatifs, référence de la facture d'origine.
  app.post('/api/invoices/:id/avoir', async (req: any, res: any) => {
    let tenantId: string | undefined;
    try {
      tenantId = await getTenantId(req.user.id);
      if (!(await ensureCanWriteInvoices(supabaseAdmin, tenantId, req.user.id, res))) return;
      const inv = await loadInvoice(tenantId, req.params.id);
      if (!inv) return res.status(404).json({ error: 'Facture introuvable.' });
      if (inv.invoice_type === 'avoir') return res.status(409).json({ error: "On n'émet pas d'avoir sur un avoir." });
      if (!inv.status || inv.status === 'Draft') {
        return res.status(409).json({ error: "Un brouillon n'a pas été émis : modifiez-le ou supprimez-le, sans avoir." });
      }
      const { data: existing } = await supabaseAdmin.from('invoices').select('id, invoice_number')
        .eq('tenant_id', tenantId).eq('corrects_invoice_id', inv.id).eq('invoice_type', 'avoir').limit(1);
      if (existing?.length) {
        return res.status(409).json({ error: `Un avoir existe déjà pour cette facture (${existing[0].invoice_number || 'brouillon'}).`, code: 'AVOIR_EXISTS', invoice_id: existing[0].id });
      }

      const reason = cleanReason(req.body?.reason);
      const id = crypto.randomUUID();
      const created_at = new Date().toISOString();
      const today = created_at.split('T')[0];
      const ref = inv.invoice_number ? `N° ${inv.invoice_number}` : 'non numérotée';
      const neg = (v: unknown) => round2(-Math.abs(Number(v) || 0));
      const { error: insErr } = await supabaseAdmin.from('invoices').insert({
        id, tenant_id: tenantId, invoice_number: await nextNumber(tenantId, 'avoir'),
        project_id: inv.project_id, client_id: inv.client_id ?? null,
        amount: neg(inv.amount), tax_amount: neg(inv.tax_amount), total_amount: neg(montantTtc(inv)),
        status: 'Draft', issue_date: today, due_date: today, created_at,
        description: [`Avoir sur la facture ${ref} du ${inv.issue_date || ''}`.trim(), reason].filter(Boolean).join('. '),
        seller_name: inv.seller_name, seller_address: inv.seller_address, seller_siret: inv.seller_siret,
        seller_vat_number: inv.seller_vat_number, seller_iban: inv.seller_iban, seller_bic: inv.seller_bic,
        vat_rate: inv.vat_rate ?? 20,
        buyer_siret: inv.buyer_siret ?? null, buyer_service_code: inv.buyer_service_code ?? null, engagement_number: inv.engagement_number ?? null,
        invoice_type: 'avoir', corrects_invoice_id: inv.id, phases: [],
      });
      if (insErr) throw insErr;
      await copyItems(tenantId, id, inv.invoice_items || [], -1);
      if (inv.billing_contact_id) {
        await supabaseAdmin.from('invoices').update({ billing_contact_id: inv.billing_contact_id }).eq('id', id).eq('tenant_id', tenantId);
      }

      await recordInvoiceStatusEvent(supabaseAdmin, tenantId, {
        invoiceId: inv.id, fromStatus: inv.status, toStatus: inv.status, source: 'archioffice', kind: 'avoir',
        relatedInvoiceId: id, userId: req.user.id, detail: reason,
      });
      const userName = await getUserName(tenantId, req.user.id, req.user.email);
      logActivity(tenantId, req.user.id, userName, `Avoir créé sur la facture ${ref}`, reason || '', id, 'invoice', 'Factures');

      res.status(201).json(await loadInvoice(tenantId, id));
    } catch (error: any) {
      captureWithContext(error, { route: 'POST /api/invoices/:id/avoir', tenantId, userId: req.user?.id });
      res.status(500).json({ error: "Création de l'avoir impossible : " + error.message });
    }
  });

  // POST /api/invoices/:id/rectificative — nouvelle facture en brouillon qui
  // reprend une facture annulée (« annule et remplace »). La note d'honoraires
  // qui pointait sur l'ancienne pointe désormais sur la nouvelle : elle redevient
  // modifiable, l'ancienne reste dans l'historique de la note.
  app.post('/api/invoices/:id/rectificative', async (req: any, res: any) => {
    let tenantId: string | undefined;
    try {
      tenantId = await getTenantId(req.user.id);
      if (!(await ensureCanWriteInvoices(supabaseAdmin, tenantId, req.user.id, res))) return;
      const inv = await loadInvoice(tenantId, req.params.id);
      if (!inv) return res.status(404).json({ error: 'Facture introuvable.' });
      if (inv.status !== 'Cancelled') {
        return res.status(409).json({ error: "Annulez d'abord la facture : une facture rectificative remplace une facture annulée.", code: 'NOT_CANCELLED' });
      }
      if (inv.invoice_type === 'avoir') return res.status(409).json({ error: 'Un avoir ne se remplace pas par une facture rectificative.' });
      const { data: existing } = await supabaseAdmin.from('invoices').select('id, invoice_number, invoice_type')
        .eq('tenant_id', tenantId).eq('corrects_invoice_id', inv.id);
      const already = (existing || []).find((r: any) => r.invoice_type !== 'avoir');
      if (already) {
        return res.status(409).json({ error: `Une facture rectificative existe déjà (${already.invoice_number || 'brouillon'}).`, code: 'RECTIFICATIVE_EXISTS', invoice_id: already.id });
      }

      const id = crypto.randomUUID();
      const created_at = new Date().toISOString();
      const today = created_at.split('T')[0];
      const ref = inv.invoice_number ? `N° ${inv.invoice_number}` : 'non numérotée';
      const mention = `Facture rectificative : annule et remplace la facture ${ref}.`;
      const { error: insErr } = await supabaseAdmin.from('invoices').insert({
        id, tenant_id: tenantId, invoice_number: await nextNumber(tenantId, 'facture'),
        project_id: inv.project_id, client_id: inv.client_id ?? null,
        amount: inv.amount ?? 0, tax_amount: inv.tax_amount ?? 0, total_amount: inv.total_amount ?? 0,
        status: 'Draft', issue_date: today, due_date: inv.due_date && inv.due_date > today ? inv.due_date : today, created_at,
        description: [mention, inv.description].filter(Boolean).join('\n'),
        seller_name: inv.seller_name, seller_address: inv.seller_address, seller_siret: inv.seller_siret,
        seller_vat_number: inv.seller_vat_number, seller_iban: inv.seller_iban, seller_bic: inv.seller_bic,
        vat_rate: inv.vat_rate ?? 20,
        buyer_siret: inv.buyer_siret ?? null, buyer_service_code: inv.buyer_service_code ?? null, engagement_number: inv.engagement_number ?? null,
        invoice_type: inv.invoice_type || 'standard', mission_id: inv.mission_id ?? null, mission_name: inv.mission_name ?? null,
        advancement_pct: inv.advancement_pct ?? 0, affaire_invoice_number: inv.affaire_invoice_number ?? null,
        phases: inv.phases ?? [], corrects_invoice_id: inv.id,
      });
      if (insErr) throw insErr;
      await copyItems(tenantId, id, inv.invoice_items || [], 1);
      if (inv.billing_contact_id) {
        await supabaseAdmin.from('invoices').update({ billing_contact_id: inv.billing_contact_id }).eq('id', id).eq('tenant_id', tenantId);
      }
      // La note d'honoraires suit la facture qui la remplace.
      const { data: relinked } = await supabaseAdmin.from('notes_honoraires')
        .update({ invoice_id: id, updated_at: created_at }).eq('tenant_id', tenantId).eq('invoice_id', inv.id).select('id');

      await recordInvoiceStatusEvent(supabaseAdmin, tenantId, {
        invoiceId: inv.id, fromStatus: inv.status, toStatus: inv.status, source: 'archioffice', kind: 'rectificative',
        relatedInvoiceId: id, userId: req.user.id,
      });
      const userName = await getUserName(tenantId, req.user.id, req.user.email);
      logActivity(tenantId, req.user.id, userName, `Facture rectificative créée pour la facture ${ref}`, '', id, 'invoice', 'Factures');

      res.status(201).json({ ...(await loadInvoice(tenantId, id)), notes_relinked: (relinked || []).length });
    } catch (error: any) {
      captureWithContext(error, { route: 'POST /api/invoices/:id/rectificative', tenantId, userId: req.user?.id });
      res.status(500).json({ error: 'Création de la facture rectificative impossible : ' + error.message });
    }
  });

  // GET /api/invoices/:id/history — la chaîne de pièces (facture d'origine,
  // avoir, rectificative) et l'historique de leurs statuts, du plus récent au
  // plus ancien. Même visibilité que GET /api/invoices/:id.
  app.get('/api/invoices/:id/history', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { data: inv } = await supabaseAdmin.from('invoices').select('id, project_id')
        .eq('id', req.params.id).eq('tenant_id', tenantId).maybeSingle();
      if (!inv) return res.status(404).json({ error: 'Facture introuvable.' });
      const role = await getCallerRole(supabaseAdmin, tenantId, req.user.id);
      const visible = await visibleProjectIds(supabaseAdmin, tenantId, req.user.id, role);
      if (visible && (!(inv as any).project_id || !visible.has((inv as any).project_id))) {
        return res.status(404).json({ error: 'Facture introuvable.' });
      }
      const chain = await loadInvoiceChain(supabaseAdmin, tenantId, req.params.id);
      const ids = chain.map((c: any) => c.id);
      const { data: events, error } = ids.length
        ? await supabaseAdmin.from('invoice_status_events').select('*').eq('tenant_id', tenantId).in('invoice_id', ids)
        : { data: [], error: null };
      if (error) console.warn('[GET /api/invoices/:id/history] historique indisponible :', error.message);
      const sorted = [...(events || [])].sort((a: any, b: any) => String(b.occurred_at).localeCompare(String(a.occurred_at)));
      res.json({ chain, events: sorted });
    } catch (error: any) {
      console.error('[GET /api/invoices/:id/history]', error);
      res.status(500).json({ error: "Historique de la facture indisponible." });
    }
  });
}
