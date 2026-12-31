// Phase 7 extraction — moved out of server.ts's "─── Odoo Integration ───"
// section. Same profile as ragic.ts: API-key based (no OAuth browser
// redirect, no webhook endpoint), sync can insert new invoice/proposal/
// project/contact rows on pull but doesn't touch the deferred Invoices/
// Proposals CRUD route handlers themselves. Explicit
// `.eq('tenant_id', tenantId)` chains kept as-is rather than
// tenantScopedFrom, matching zohoInvoice.ts/zohoBooks.ts/ragic.ts.
import { alignerOrganismes } from '../organismes';
import { lignesOdoo } from '../connectorTotals';
import type { Express } from 'express';
import { selectAllPages } from '../selectAllPages';
import axios from 'axios';
import { assertPublicHttpUrl } from '../ssrfGuard';
import { resolveInvoiceClientId } from '../invoiceClientContact';
import { applyRemoteStatusToLocal } from '../invoiceStatusEvents';
import crypto from 'crypto';

/**
 * res.partner values from a local `contacts` row — the exact shape the
 * contacts push (below, in the sync route) already builds, extracted so
 * pushInvoiceToOdoo can create the SAME kind of partner for an invoice's
 * Maître d'Ouvrage without duplicating the mapping. `ref` carries the SIRET
 * (Odoo's res.partner has no dedicated French SIRET field; `ref`, the
 * generic "Reference" field, is already what the contacts sync uses — see
 * below) and `vat` the intracommunautaire VAT number.
 */
function buildOdooPartnerVals(c: any) {
  return {
    name: [c.first_name, c.last_name].filter(Boolean).join(' ') || c.company_name || 'Contact',
    email: c.email ?? c.email_work ?? '',
    phone: c.phone ?? c.phone_mobile ?? c.phone_work ?? '',
    street: c.address ?? c.address_work_street ?? '',
    city: c.city ?? c.address_work_city ?? '',
    zip: c.zip ?? c.address_work_zip ?? '',
    vat: c.vat_number ?? '',
    ref: c.siret ?? '',
    comment: c.notes ?? '',
    customer_rank: 1,
    is_company: !!(c.company_name && !c.first_name),
    company_name: c.company_name ?? '',
  };
}

/**
 * The Odoo partner id an invoice's Maître d'Ouvrage resolves to — reuses the
 * contact's own `odoo_id` once it has one (set by the contacts push in the
 * sync route below, or by a prior call here), otherwise pushes it to Odoo
 * for the first time. Without this, `pushInvoiceToOdoo` created invoices
 * with no `partner_id` at all: a legal document with no buyer identity,
 * even though Odoo's own contact sync already carries the SIRET/address/
 * phone this needed.
 */
async function resolveOdooPartnerIdForInvoice(
  supabaseAdmin: any,
  tenantId: string,
  rpc: (model: string, method: string, args: any[], kwargs?: any) => Promise<any>,
  inv: { client_id?: string | null; project_id?: string | null },
): Promise<number | null> {
  const clientId = await resolveInvoiceClientId(supabaseAdmin, tenantId, inv);
  if (!clientId) return null;
  const { data: contact } = await supabaseAdmin.from('contacts').select('*').eq('id', clientId).eq('tenant_id', tenantId).maybeSingle();
  const c = contact as any;
  if (!c) return null;
  if (c.odoo_id) return c.odoo_id;
  const newId = await rpc('res.partner', 'create', [buildOdooPartnerVals(c)]);
  if (newId) await supabaseAdmin.from('contacts').update({ odoo_id: newId }).eq('id', c.id).eq('tenant_id', tenantId);
  return newId || null;
}

export interface RouteDeps {
  supabaseAdmin: any;
  getTenantId: (userId: string) => Promise<string>;
  requireTenantAdmin: (userId: string) => Promise<string>;
  getUserName: (tenantId: string, userId: string, email?: string) => Promise<string>;
  logActivity: (tenantId: string, userId: string, userName: string, action: string, target: string, targetId: string, targetType: string, category: string) => void;
}

// Calls Odoo JSON-RPC endpoint with API key authentication (Odoo 14+)
async function odooRpc(url: string, db: string, username: string, apiKey: string, model: string, method: string, args: any[], kwargs: any = {}) {
  const resp = await axios.post(
    `${url}/web/dataset/call_kw`,
    {
      jsonrpc: '2.0',
      method: 'call',
      params: { model, method, args, kwargs },
    },
    {
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Basic ${Buffer.from(`${username}:${apiKey}`).toString('base64')}`,
      },
      params: { db },
    }
  );
  if (resp.data?.error) throw new Error(resp.data.error.data?.message ?? resp.data.error.message ?? 'Odoo RPC error');
  return resp.data?.result;
}

/**
 * Statut ArchiOffice d'une pièce Odoo (account.move, facture ou avoir).
 * `state` passe d'abord : `cancel` = annulée, `draft` = brouillon. Une
 * facture entièrement extournée par un avoir (`payment_state = reversed`)
 * est annulée elle aussi : elle n'est plus due, comme une facture annulée.
 * Avant décembre 2026, `cancel` n'était pas lu et `reversed` donnait
 * « Brouillon » : une facture annulée dans Odoo restait due dans ArchiOffice.
 */
export function mapOdooMoveStatus(move: any): 'Draft' | 'Sent' | 'Paid' | 'Cancelled' {
  if (move?.state === 'cancel' || move?.payment_state === 'reversed') return 'Cancelled';
  if (move?.state === 'draft') return 'Draft';
  if (move?.payment_state === 'paid') return 'Paid';
  return 'Sent';
}

/** Motif d'annulation lu chez Odoo, pour l'historique. */
export function odooCancelDetail(move: any): string {
  return move?.payment_state === 'reversed' && move?.state !== 'cancel'
    ? 'Facture extournée par un avoir dans Odoo'
    : 'Facture annulée dans Odoo';
}

/** Date ISO d'un horodatage Odoo (« 2026-12-18 10:12:03 », en UTC) ; null si illisible. */
export function odooTimestamp(value: unknown): string | null {
  if (typeof value !== 'string' || !value) return null;
  const time = Date.parse(value.includes('T') ? value : `${value.replace(' ', 'T')}Z`);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

type OdooRpc = (model: string, method: string, args: any[], kwargs?: any) => Promise<any>;

/** Client RPC Odoo du cabinet ; null quand Odoo n'est pas configuré. */
export async function openOdooRpc(supabaseAdmin: any, tenantId: string): Promise<OdooRpc | null> {
  const { data: settings } = await supabaseAdmin.from('settings').select('*').eq('tenant_id', tenantId).maybeSingle();
  const s = settings as any;
  if (!s?.odoo_url || !s?.odoo_api_key || !s?.odoo_username || !s?.odoo_db) return null;
  await assertPublicHttpUrl(s.odoo_url);
  return (model, method, args, kwargs) => odooRpc(s.odoo_url, s.odoo_db, s.odoo_username, s.odoo_api_key, model, method, args, kwargs);
}

/**
 * Annule une pièce dans Odoo : une pièce comptabilisée repasse en brouillon
 * puis est annulée (`button_draft`, `button_cancel`). Si l'annulation échoue
 * après le retour en brouillon, la pièce est recomptabilisée pour ne pas
 * rester en brouillon chez Odoo. Renvoie 'missing' si la pièce n'existe plus
 * dans Odoo (supprimée là-bas) : l'annulation se fait alors seulement ici.
 */
export async function cancelOdooInvoice(rpc: OdooRpc, odooId: number): Promise<'cancelled' | 'already' | 'missing'> {
  const read = async () => ((await rpc('account.move', 'search_read', [[['id', '=', odooId]]],
    { fields: ['id', 'state', 'payment_state'], limit: 1 })) ?? [])[0];
  const move = await read();
  if (!move) return 'missing';
  if (move.state === 'cancel') return 'already';
  const wasPosted = move.state === 'posted';
  if (wasPosted) await rpc('account.move', 'button_draft', [[odooId]]);
  try {
    await rpc('account.move', 'button_cancel', [[odooId]]);
    const after = await read();
    if (after?.state !== 'cancel') throw new Error("Odoo n'a pas annulé la pièce");
  } catch (err) {
    if (wasPosted) {
      await rpc('account.move', 'action_post', [[odooId]]).catch((e: any) =>
        console.error('[odoo] pièce restée en brouillon après un échec d\'annulation', odooId, e?.message));
    }
    throw err;
  }
  return 'cancelled';
}

/**
 * Pousse un avoir ArchiOffice dans Odoo comme `out_refund` lié à la facture
 * d'origine (`reversed_entry_id`), puis le comptabilise pour qu'Odoo le
 * numérote. Idempotent par `ref = archioffice:<id>`.
 */
export async function pushAvoirToOdoo(rpc: OdooRpc, avoir: any, originalOdooId: number): Promise<{ id: number; name: string | null }> {
  const ref = `archioffice:${avoir.id}`;
  const found = ((await rpc('account.move', 'search_read', [[['ref', '=', ref], ['move_type', '=', 'out_refund']]],
    { fields: ['id', 'name', 'state'], limit: 1 })) ?? [])[0];
  let id: number | null = found?.id ?? null;
  if (!id) {
    const original = ((await rpc('account.move', 'search_read', [[['id', '=', originalOdooId]]],
      { fields: ['id', 'partner_id'], limit: 1 })) ?? [])[0];
    if (!original) throw new Error("facture d'origine introuvable dans Odoo");
    id = await rpc('account.move', 'create', [{
      move_type: 'out_refund',
      ref,
      reversed_entry_id: originalOdooId,
      partner_id: Array.isArray(original.partner_id) ? original.partner_id[0] : undefined,
      invoice_date: avoir.issue_date ? String(avoir.issue_date).split('T')[0] : false,
      invoice_line_ids: await lignesOdoo(rpc, avoir, { avoir: true }),
    }]);
    if (!id) throw new Error("création de l'avoir Odoo échouée");
  }
  if (!found || found.state === 'draft') await rpc('account.move', 'action_post', [[id]]);
  const posted = ((await rpc('account.move', 'search_read', [[['id', '=', id]]], { fields: ['id', 'name'], limit: 1 })) ?? [])[0];
  return { id: id as number, name: posted?.name && posted.name !== '/' ? posted.name : null };
}

/**
 * Pushes ONE invoice to Odoo (account.move) at creation time, for
 * server/invoiceAccountingSync.ts. Odoo has no `reference_number`-style
 * field built for this, so idempotency piggybacks on `ref` (Customer
 * Reference): it's searched before create, tagged with our own prefix so it
 * never collides with a `ref` a user typed by hand in Odoo directly.
 */
export async function pushInvoiceToOdoo(
  supabaseAdmin: any,
  tenantId: string,
  inv: any,
  idempotencyKey: string,
): Promise<{ external_id: string; invoice_number: string; status: string }> {
  const { data: settings } = await supabaseAdmin.from('settings').select('*').eq('tenant_id', tenantId).single();
  const s = settings as any;
  if (!s?.odoo_url || !s?.odoo_api_key || !s?.odoo_username || !s?.odoo_db) throw new Error('Odoo non configuré');
  await assertPublicHttpUrl(s.odoo_url);

  const rpc = (model: string, method: string, args: any[], kwargs?: any) =>
    odooRpc(s.odoo_url, s.odoo_db, s.odoo_username, s.odoo_api_key, model, method, args, kwargs);

  const ref = `archioffice:${idempotencyKey}`;
  const existing = await rpc('account.move', 'search_read', [[['ref', '=', ref]]], { fields: ['id', 'name', 'state', 'payment_state'], limit: 1 });
  const already = (existing ?? [])[0];
  if (already) {
    return { external_id: String(already.id), invoice_number: already.name, status: mapOdooMoveStatus(already) };
  }

  const partnerId = await resolveOdooPartnerIdForInvoice(supabaseAdmin, tenantId, rpc, inv);
  const vals = {
    move_type: 'out_invoice',
    ref,
    partner_id: partnerId || undefined,
    invoice_date: inv.issue_date ? String(inv.issue_date).split('T')[0] : false,
    invoice_date_due: inv.due_date ? String(inv.due_date).split('T')[0] : false,
    invoice_line_ids: await lignesOdoo(rpc, inv),
  };
  const newId = await rpc('account.move', 'create', [vals]);
  if (!newId) throw new Error('Création Odoo échouée');
  const [created] = await rpc('account.move', 'search_read', [[['id', '=', newId]]], { fields: ['id', 'name', 'state', 'payment_state'], limit: 1 });
  return { external_id: String(newId), invoice_number: created?.name || '/', status: mapOdooMoveStatus(created) };
}

export function registerOdooRoutes(app: Express, { supabaseAdmin, getTenantId, getUserName, logActivity, requireTenantAdmin }: RouteDeps) {
  // GET /api/odoo/status
  app.get('/api/odoo/status', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { data: settings } = await supabaseAdmin.from('settings').select('odoo_url,odoo_api_key').eq('tenant_id', tenantId).single();
      const connected = !!(settings as any)?.odoo_url && !!(settings as any)?.odoo_api_key;
      res.json({ connected });
    } catch (error: any) {
      console.error("[GET /api/odoo/status]", error);
      res.status(500).json({ error: error.message });
    }
  });

  // DELETE /api/odoo/disconnect
  app.delete('/api/odoo/disconnect', async (req: any, res: any) => {
    try {
      const tenantId = await requireTenantAdmin(req.user.id);
      await supabaseAdmin.from('settings').update({
        odoo_url: null, odoo_db: null, odoo_username: null, odoo_api_key: null,
      }).eq('tenant_id', tenantId);
      const userName = await getUserName(tenantId, req.user.id, req.user.email);
      logActivity(tenantId, req.user.id, userName, 'Déconnexion d\'Odoo', '', tenantId, 'integration', 'Intégrations');
      res.json({ success: true });
    } catch (error: any) {
      console.error("[DELETE /api/odoo/disconnect]", error);
      res.status(error.status || 500).json({ error: error.message });
    }
  });

  // POST /api/odoo/sync  — bidirectional sync for contacts, projects, invoices, proposals
  app.post('/api/odoo/sync', async (req: any, res: any) => {
    try {
      const tenantId = await requireTenantAdmin(req.user.id);
      const { data: settings } = await supabaseAdmin.from('settings').select('*').eq('tenant_id', tenantId).single();
      const s = settings as any;
      if (!s?.odoo_url || !s?.odoo_api_key || !s?.odoo_username || !s?.odoo_db) {
        return res.status(400).json({ error: 'Odoo non configuré. Veuillez renseigner l\'URL, la base de données, l\'identifiant et la clé API dans les Paramètres.' });
      }

      // The stored Odoo URL is used verbatim as an outbound RPC target —
      // validate it resolves to a public host so a private/internal URL saved
      // in settings can't turn this sync into an SSRF proxy.
      try {
        await assertPublicHttpUrl(s.odoo_url);
      } catch (e: any) {
        return res.status(e.status || 400).json({ error: `URL Odoo non autorisée : ${e.message}` });
      }

      const rpc = (model: string, method: string, args: any[], kwargs?: any) =>
        odooRpc(s.odoo_url, s.odoo_db, s.odoo_username, s.odoo_api_key, model, method, args, kwargs);

      const results: Record<string, { pushed: number; pulled: number; errors: string[] }> = {};

      // ── Contacts ─────────────────────────────────────────────────────────────
      try {
        const out = { pushed: 0, pulled: 0, errors: [] as string[] };

        // Push: ArchiOffice → Odoo res.partner
        const { data: contacts } = await selectAllPages(() => supabaseAdmin.from('contacts').select('*').eq('tenant_id', tenantId));
        for (const c of (contacts ?? [])) {
          try {
            const vals = buildOdooPartnerVals(c);
            if (c.odoo_id) {
              await rpc('res.partner', 'write', [[c.odoo_id], vals]);
            } else {
              const newId = await rpc('res.partner', 'create', [vals]);
              if (newId) await supabaseAdmin.from('contacts').update({ odoo_id: newId }).eq('id', c.id).eq('tenant_id', tenantId);
            }
            out.pushed++;
          } catch (err: any) {
            console.error("[POST /api/odoo/sync]", err); out.errors.push(`Push contact ${c.id}: ${err.message}`); }
        }

        // Pull: Odoo res.partner → ArchiOffice
        try {
          const partners = await rpc('res.partner', 'search_read',
            [[['customer_rank', '>', 0]]],
            { fields: ['id', 'name', 'email', 'phone', 'street', 'city', 'zip', 'vat', 'ref', 'comment', 'is_company', 'company_name'], limit: 500 }
          );
          for (const p of (partners ?? [])) {
            try {
              const nameParts = (p.name ?? '').split(' ');
              const mapped = {
                first_name: nameParts[0] ?? '',
                last_name: nameParts.slice(1).join(' ') ?? '',
                email: p.email ?? '',
                phone: p.phone ?? '',
                address: p.street ?? '',
                city: p.city ?? '',
                zip: p.zip ?? '',
                vat_number: p.vat ?? '',
                siret: p.ref ?? '',
                notes: p.comment ?? '',
                company_name: p.company_name ?? '',
                candidatures: '', affaires: '', logo: '', ca_amount: 0,
                electronic_signature: '', contact_references: '', tags: '', created_by: 'odoo',
              };
              const { data: existing } = await supabaseAdmin.from('contacts').select('id').eq('odoo_id', p.id).eq('tenant_id', tenantId).maybeSingle();
              if (existing) {
                await supabaseAdmin.from('contacts').update(mapped).eq('id', (existing as any).id).eq('tenant_id', tenantId);
              } else {
                await supabaseAdmin.from('contacts').insert({ ...mapped, odoo_id: p.id, tenant_id: tenantId, created_at: new Date().toISOString() });
              }
              out.pulled++;
            } catch (err: any) {
              console.error("[POST /api/odoo/sync]", err); out.errors.push(`Pull partner ${p.id}: ${err.message}`); }
          }
        } catch (err: any) {
          console.error("[POST /api/odoo/sync]", err); out.errors.push(`Pull contacts échoué: ${err.message}`); }

        results.contacts = out;
      } catch (err: any) {
        console.error("[POST /api/odoo/sync]", err); results.contacts = { pushed: 0, pulled: 0, errors: [err.message] }; }

      // ── Projects ─────────────────────────────────────────────────────────────
      try {
        const out = { pushed: 0, pulled: 0, errors: [] as string[] };

        const { data: projects } = await supabaseAdmin.from('projects').select('*').eq('tenant_id', tenantId);
        for (const p of (projects ?? [])) {
          try {
            const vals = {
              name: p.name ?? '',
              description: p.description ?? '',
              date_start: p.start_date ? p.start_date.split('T')[0] : false,
              date: p.end_date ? p.end_date.split('T')[0] : false,
            };
            if (p.odoo_id) {
              await rpc('project.project', 'write', [[p.odoo_id], vals]);
            } else {
              const newId = await rpc('project.project', 'create', [vals]);
              if (newId) await supabaseAdmin.from('projects').update({ odoo_id: newId }).eq('id', p.id).eq('tenant_id', tenantId);
            }
            out.pushed++;
          } catch (err: any) {
            console.error("[POST /api/odoo/sync]", err); out.errors.push(`Push project ${p.id}: ${err.message}`); }
        }

        // Pull
        try {
          const odooProjects = await rpc('project.project', 'search_read',
            [[]],
            { fields: ['id', 'name', 'description', 'date_start', 'date'], limit: 200 }
          );
          for (const op of (odooProjects ?? [])) {
            try {
              const mapped = {
                name: op.name ?? '',
                description: op.description ?? '',
                start_date: op.date_start ?? null,
                end_date: op.date ?? null,
                status: 'Planning' as const,
                budget: 0,
                client: '',
              };
              const { data: existing } = await supabaseAdmin.from('projects').select('id').eq('odoo_id', op.id).eq('tenant_id', tenantId).maybeSingle();
              if (existing) {
                await supabaseAdmin.from('projects').update(mapped).eq('id', (existing as any).id).eq('tenant_id', tenantId);
              } else {
                await supabaseAdmin.from('projects').insert({ ...mapped, odoo_id: op.id, tenant_id: tenantId });
              }
              out.pulled++;
            } catch (err: any) {
              console.error("[POST /api/odoo/sync]", err); out.errors.push(`Pull project ${op.id}: ${err.message}`); }
          }
        } catch (err: any) {
          console.error("[POST /api/odoo/sync]", err); out.errors.push(`Pull projects échoué: ${err.message}`); }

        results.projects = out;
      } catch (err: any) {
        console.error("[POST /api/odoo/sync]", err); results.projects = { pushed: 0, pulled: 0, errors: [err.message] }; }

      // ── Invoices ─────────────────────────────────────────────────────────────
      try {
        const out = { pushed: 0, pulled: 0, errors: [] as string[] };

        const { data: invoices } = await supabaseAdmin.from('invoices').select('*, invoice_items(*)').eq('tenant_id', tenantId);
        // Une facture annulée ne se réécrit pas dans Odoo (l'annulation y est
        // faite par POST /api/invoices/:id/cancel), et un avoir part comme
        // `out_refund` à l'étape suivante, jamais comme facture.
        for (const inv of (invoices ?? []).filter((i: any) => i.status !== 'Cancelled' && i.invoice_type !== 'avoir')) {
          try {
            const partnerId = await resolveOdooPartnerIdForInvoice(supabaseAdmin, tenantId, rpc, inv);
            const vals = {
              move_type: 'out_invoice',
              name: inv.invoice_number ?? '/',
              ref: inv.description ?? '',
              partner_id: partnerId || undefined,
              invoice_date: inv.issue_date ? inv.issue_date.split('T')[0] : false,
              invoice_date_due: inv.due_date ? inv.due_date.split('T')[0] : false,
              invoice_line_ids: inv.odoo_id ? [] : await lignesOdoo(rpc, inv),
            };
            if (inv.odoo_id) {
              await rpc('account.move', 'write', [[inv.odoo_id], { ref: vals.ref, invoice_date_due: vals.invoice_date_due, partner_id: vals.partner_id }]);
            } else {
              const newId = await rpc('account.move', 'create', [vals]);
              if (newId) await supabaseAdmin.from('invoices').update({ odoo_id: newId }).eq('id', inv.id).eq('tenant_id', tenantId);
            }
            out.pushed++;
          } catch (err: any) {
            console.error("[POST /api/odoo/sync]", err); out.errors.push(`Push invoice ${inv.id}: ${err.message}`); }
        }

        // Avoirs émis dans ArchiOffice : poussés comme `out_refund` liés à la
        // facture d'origine, une seule fois (odoo_id renseigné ensuite).
        const byId = new Map<string, any>((invoices ?? []).map((i: any) => [i.id, i]));
        for (const avoir of (invoices ?? []).filter((i: any) => i.invoice_type === 'avoir' && i.status !== 'Draft' && !i.odoo_id)) {
          try {
            const original = avoir.corrects_invoice_id ? byId.get(avoir.corrects_invoice_id) : null;
            if (!original?.odoo_id) continue;
            const { data: items } = await supabaseAdmin.from('invoice_items').select('*').eq('invoice_id', avoir.id).eq('tenant_id', tenantId);
            const created = await pushAvoirToOdoo(rpc, { ...avoir, items: items || [] }, original.odoo_id);
            const patch: Record<string, unknown> = { odoo_id: created.id };
            if (!avoir.invoice_number && created.name) patch.invoice_number = created.name;
            await supabaseAdmin.from('invoices').update(patch).eq('id', avoir.id).eq('tenant_id', tenantId);
            out.pushed++;
          } catch (err: any) {
            console.error("[POST /api/odoo/sync]", err); out.errors.push(`Push avoir ${avoir.id}: ${err.message}`); }
        }

        // Pull : factures et avoirs. Le statut suit Odoo, annulation comprise
        // (`state = cancel` ou facture extournée), avec sa trace dans
        // l'historique ; la facture annulée garde son numéro.
        try {
          const odooInvoices = await rpc('account.move', 'search_read',
            [[['move_type', 'in', ['out_invoice', 'out_refund']]]],
            { fields: ['id', 'name', 'move_type', 'state', 'amount_untaxed', 'amount_tax', 'amount_total', 'payment_state', 'invoice_date', 'invoice_date_due', 'ref', 'partner_id', 'reversed_entry_id', 'write_date'], limit: 500 }
          );
          const { data: localLinked } = await supabaseAdmin.from('invoices').select('id, odoo_id, status, invoice_number, amount, tax_amount').eq('tenant_id', tenantId);
          const localByOdooId = new Map<number, any>((localLinked ?? []).filter((r: any) => r.odoo_id).map((r: any) => [Number(r.odoo_id), r]));
          // Factures d'abord : l'avoir retrouve ainsi sa facture d'origine
          // même quand les deux arrivent dans la même synchro.
          const ordered = [...(odooInvoices ?? [])].sort((a: any, b: any) =>
            (a.move_type === 'out_refund' ? 1 : 0) - (b.move_type === 'out_refund' ? 1 : 0));
          for (const oi of ordered) {
            try {
              // Odoo returns a many2one as [id, display_name], or false when
              // unset — the contacts sync above already pulls every
              // res.partner into `contacts` keyed by odoo_id, so a match here
              // is a lookup, never a new contact to create.
              let clientId: string | null = null;
              if (Array.isArray(oi.partner_id) && oi.partner_id[0]) {
                const { data: partnerContact } = await supabaseAdmin.from('contacts')
                  .select('id').eq('odoo_id', oi.partner_id[0]).eq('tenant_id', tenantId).maybeSingle();
                clientId = (partnerContact as any)?.id || null;
              }
              const isRefund = oi.move_type === 'out_refund';
              const sign = isRefund ? -1 : 1;
              const amount = (v: unknown) => sign * Math.abs(Number(v) || 0);
              const status = mapOdooMoveStatus(oi);
              const changedAt = odooTimestamp(oi.write_date);
              const correctedOdooId = Array.isArray(oi.reversed_entry_id) ? oi.reversed_entry_id[0] : null;
              const corrected = correctedOdooId ? localByOdooId.get(Number(correctedOdooId)) : null;
              const fields: Record<string, unknown> = {
                ...(oi.name && oi.name !== '/' ? { invoice_number: oi.name } : {}),
                amount: amount(oi.amount_untaxed),
                tax_amount: amount(oi.amount_tax),
                total_amount: amount(oi.amount_total),
                issue_date: oi.invoice_date || null,
                due_date: oi.invoice_date_due || null,
                ...(isRefund ? { invoice_type: 'avoir' } : {}),
                ...(corrected ? { corrects_invoice_id: corrected.id } : {}),
              };
              const existing = localByOdooId.get(Number(oi.id));
              // Facture partie d'ici sans TVA avant décembre 2026 : Odoo renvoie le
              // même HT et une TVA nulle. Garder nos montants et le dire, plutôt
              // que d'effacer la TVA de la facture d'origine.
              if (existing && Number(existing.tax_amount) && !fields.tax_amount && Math.abs(Number(existing.amount) - Number(fields.amount)) < 0.01) {
                delete fields.amount; delete fields.tax_amount; delete fields.total_amount;
                out.errors.push(`${oi.name || existing.invoice_number || existing.id} : sans TVA dans Odoo alors qu'elle en porte dans ArchiOffice. Corrigez-la dans Odoo.`);
              }
              if (existing) {
                // Ni project_id ni created_at : la synchro ne défait pas le
                // rattachement de la facture à son affaire. clientId only
                // overwrites when Odoo actually has a partner on it.
                await supabaseAdmin.from('invoices').update({ ...fields, ...(clientId ? { client_id: clientId } : {}) })
                  .eq('id', existing.id).eq('tenant_id', tenantId);
                await applyRemoteStatusToLocal(supabaseAdmin, tenantId, existing, {
                  status, changedAt, source: 'odoo', cancelDetail: status === 'Cancelled' ? odooCancelDetail(oi) : null,
                });
              } else {
                const id = crypto.randomUUID();
                await supabaseAdmin.from('invoices').insert({
                  id, ...fields, status, description: isRefund && !oi.ref ? 'Avoir importé d\'Odoo' : (oi.ref ?? ''),
                  project_id: '', created_at: new Date().toISOString(),
                  client_id: clientId, odoo_id: oi.id, tenant_id: tenantId,
                  ...(status === 'Cancelled' ? { cancelled_at: changedAt, cancelled_source: 'odoo', cancellation_reason: odooCancelDetail(oi) } : {}),
                });
                localByOdooId.set(Number(oi.id), { id, odoo_id: oi.id, status });
              }
              out.pulled++;
            } catch (err: any) {
              console.error("[POST /api/odoo/sync]", err); out.errors.push(`Pull invoice ${oi.id}: ${err.message}`); }
          }
        } catch (err: any) {
          console.error("[POST /api/odoo/sync]", err); out.errors.push(`Pull invoices échoué: ${err.message}`); }

        results.invoices = out;
      } catch (err: any) {
        console.error("[POST /api/odoo/sync]", err); results.invoices = { pushed: 0, pulled: 0, errors: [err.message] }; }

      // ── Proposals / Devis ─────────────────────────────────────────────────────
      try {
        const out = { pushed: 0, pulled: 0, errors: [] as string[] };

        const { data: proposals } = await supabaseAdmin.from('proposals').select('*').eq('tenant_id', tenantId);
        for (const prop of (proposals ?? [])) {
          try {
            const vals = {
              name: prop.title ?? 'Devis',
              note: prop.description ?? '',
              client_order_ref: prop.project_code ?? '',
            };
            if (prop.odoo_id) {
              await rpc('sale.order', 'write', [[prop.odoo_id], vals]);
            } else {
              const newId = await rpc('sale.order', 'create', [vals]);
              if (newId) await supabaseAdmin.from('proposals').update({ odoo_id: newId }).eq('id', prop.id).eq('tenant_id', tenantId);
            }
            out.pushed++;
          } catch (err: any) {
            console.error("[POST /api/odoo/sync]", err); out.errors.push(`Push proposal ${prop.id}: ${err.message}`); }
        }

        // Pull
        try {
          const odooOrders = await rpc('sale.order', 'search_read',
            [[]],
            { fields: ['id', 'name', 'amount_untaxed', 'state', 'note', 'date_order', 'partner_id'], limit: 200 }
          );
          const saleStateMap: Record<string, string> = { draft: 'Draft', sent: 'Sent', sale: 'Accepted', done: 'Accepted', cancel: 'Rejected' };
          for (const so of (odooOrders ?? [])) {
            try {
              const mapped = {
                title: so.name ?? '',
                client_name: so.partner_id?.[1] ?? '',
                // Un devis ArchiOffice est en HT.
                amount: so.amount_untaxed ?? 0,
                status: saleStateMap[so.state] ?? 'Draft',
                description: so.note ?? '',
                created_at: so.date_order ?? new Date().toISOString(),
              };
              const { data: existing } = await supabaseAdmin.from('proposals').select('id').eq('odoo_id', so.id).eq('tenant_id', tenantId).maybeSingle();
              if (existing) {
                // Un devis envoyé d'ici arrive chez Odoo sans ligne, donc à zéro :
                // ce zéro n'écrase pas son montant.
                const { amount: montantOdoo, ...reste } = mapped;
                await supabaseAdmin.from('proposals').update(montantOdoo > 0 ? mapped : reste).eq('id', (existing as any).id).eq('tenant_id', tenantId);
              } else {
                await supabaseAdmin.from('proposals').insert({ ...mapped, client_id: '', odoo_id: so.id, tenant_id: tenantId });
              }
              out.pulled++;
            } catch (err: any) {
              console.error("[POST /api/odoo/sync]", err); out.errors.push(`Pull sale.order ${so.id}: ${err.message}`); }
          }
        } catch (err: any) {
          console.error("[POST /api/odoo/sync]", err); out.errors.push(`Pull proposals échoué: ${err.message}`); }

        results.proposals = out;
      } catch (err: any) {
        console.error("[POST /api/odoo/sync]", err); results.proposals = { pushed: 0, pulled: 0, errors: [err.message] }; }

      const totalPushed = Object.values(results).reduce((sum, r) => sum + (r?.pushed || 0), 0);
      const totalPulled = Object.values(results).reduce((sum, r) => sum + (r?.pulled || 0), 0);
      const userName = await getUserName(tenantId, req.user.id, req.user.email);
      logActivity(tenantId, req.user.id, userName, `Synchronisation Odoo (${totalPushed} envoyée(s), ${totalPulled} reçue(s))`, '', tenantId, 'integration', 'Intégrations');
      await alignerOrganismes(supabaseAdmin, tenantId);
      res.json({ results });
    } catch (error: any) {
      console.error('[Odoo sync error]', error.message);
      res.status(error.status || 500).json({ error: error.message || 'Sync Odoo échouée' });
    }
  });

  // POST /api/odoo/test  — test connectivity without syncing
  app.post('/api/odoo/test', async (req: any, res: any) => {
    try {
      const tenantId = await requireTenantAdmin(req.user.id);
      const { data: settings } = await supabaseAdmin.from('settings').select('odoo_url,odoo_db,odoo_username,odoo_api_key').eq('tenant_id', tenantId).single();
      const s = settings as any;
      if (!s?.odoo_url || !s?.odoo_api_key || !s?.odoo_username || !s?.odoo_db) {
        return res.status(400).json({ error: 'Configuration incomplète' });
      }
      // Simple connectivity test: list Odoo companies
      const result = await odooRpc(s.odoo_url, s.odoo_db, s.odoo_username, s.odoo_api_key, 'res.company', 'search_read', [[]], { fields: ['name'], limit: 1 });
      const company = result?.[0]?.name ?? 'Odoo';
      res.json({ connected: true, company });
    } catch (error: any) {
      console.error("[POST /api/odoo/test]", error);
      res.status(error.status || 400).json({ connected: false, error: error.message });
    }
  });
}
