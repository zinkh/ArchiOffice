// Historique des statuts d'une facture (supabase/migrate_invoice_cancellation.sql).
//
// Écrit par la synchro Zoho (Invoice et Books) et Odoo, par l'annulation depuis
// ArchiOffice et par la création d'un avoir ou d'une facture rectificative ;
// lu par GET /api/invoices/:id/history (notes d'honoraires, page Factures).
//
// Best effort : l'historique accompagne le changement de statut, il ne le
// conditionne pas. Une instance qui n'a pas joué la migration (table absente)
// garde un changement de statut correct, simplement sans trace ; l'échec est
// journalisé, jamais avalé en silence.

export type InvoiceEventSource = 'zoho_invoice' | 'zoho_books' | 'odoo' | 'archioffice';
export type InvoiceEventKind = 'status' | 'cancelled' | 'restored' | 'avoir' | 'rectificative';

export interface InvoiceStatusEventInput {
  invoiceId: string;
  fromStatus: string | null;
  toStatus: string;
  source: InvoiceEventSource;
  kind?: InvoiceEventKind;
  relatedInvoiceId?: string | null;
  detail?: string | null;
  userId?: string | null;
  occurredAt?: string | null;
}

export async function recordInvoiceStatusEvent(supabaseAdmin: any, tenantId: string, event: InvoiceStatusEventInput): Promise<void> {
  const { error } = await supabaseAdmin.from('invoice_status_events').insert({
    id: crypto.randomUUID(),
    tenant_id: tenantId,
    invoice_id: event.invoiceId,
    from_status: event.fromStatus,
    to_status: event.toStatus,
    source: event.source,
    kind: event.kind || 'status',
    related_invoice_id: event.relatedInvoiceId || null,
    detail: event.detail || null,
    user_id: event.userId || null,
    occurred_at: event.occurredAt || new Date().toISOString(),
    created_at: new Date().toISOString(),
  });
  if (error) console.warn('[invoice_status_events] historique non enregistré :', error.message);
}

/**
 * Factures liées à `invoiceId` par `corrects_invoice_id`, dans les deux sens :
 * celles qu'elle corrige (en remontant la chaîne) et celles qui la corrigent
 * (avoirs, rectificatives). Bornée pour qu'une chaîne corrompue ne boucle pas.
 */
export async function loadInvoiceChain(supabaseAdmin: any, tenantId: string, invoiceId: string): Promise<any[]> {
  const cols = 'id, invoice_number, status, invoice_type, issue_date, total_amount, amount, cancelled_at, cancelled_source, cancellation_reason, corrects_invoice_id, created_at';
  const byId = new Map<string, any>();
  const queue = [invoiceId];
  for (let guard = 0; queue.length && guard < 50; guard++) {
    const id = queue.shift() as string;
    if (byId.has(id)) continue;
    const { data: row } = await supabaseAdmin.from('invoices').select(cols).eq('id', id).eq('tenant_id', tenantId).maybeSingle();
    if (!row) continue;
    byId.set(id, row);
    if ((row as any).corrects_invoice_id && !byId.has((row as any).corrects_invoice_id)) queue.push((row as any).corrects_invoice_id);
    const { data: children } = await supabaseAdmin.from('invoices').select('id').eq('tenant_id', tenantId).eq('corrects_invoice_id', id);
    for (const c of (children || [])) if (!byId.has(c.id)) queue.push(c.id);
  }
  return [...byId.values()].sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')));
}

const SOURCE_NAMES: Record<InvoiceEventSource, string> = {
  zoho_invoice: 'Zoho', zoho_books: 'Zoho', odoo: 'Odoo', archioffice: 'ArchiOffice',
};

/**
 * Reporte sur la facture locale le statut lu chez le connecteur comptable
 * (Zoho, Odoo) : annulation (`cancelled_at`, `cancelled_source`), levée d'une
 * annulation, ou simple changement de statut, avec sa trace dans l'historique.
 * Renvoie false quand rien ne change.
 */
export async function applyRemoteStatusToLocal(
  supabaseAdmin: any,
  tenantId: string,
  local: { id: string; status: string },
  remote: { status: string | null; changedAt: string | null; source: InvoiceEventSource; cancelDetail?: string | null },
): Promise<boolean> {
  const newStatus = remote.status;
  if (!newStatus || newStatus === local.status) return false;
  const changedAt = remote.changedAt || new Date().toISOString();
  const name = SOURCE_NAMES[remote.source];

  const patch: Record<string, unknown> = { status: newStatus };
  let kind: 'status' | 'cancelled' | 'restored' = 'status';
  if (newStatus === 'Cancelled') {
    kind = 'cancelled';
    patch.cancelled_at = changedAt;
    patch.cancelled_source = remote.source;
    if (remote.cancelDetail) patch.cancellation_reason = remote.cancelDetail;
  } else if (local.status === 'Cancelled') {
    kind = 'restored';
    patch.cancelled_at = null;
    patch.cancelled_source = null;
    patch.cancellation_reason = null;
  }

  let { error } = await supabaseAdmin.from('invoices').update(patch).eq('id', local.id).eq('tenant_id', tenantId);
  if (error && kind !== 'status') {
    // Instance sans la migration (colonnes cancelled_* absentes) : le statut
    // passe quand même, c'est lui que la synchro doit garder fidèle.
    console.warn(`[${remote.source} sync] colonnes d'annulation absentes, statut seul :`, error.message);
    ({ error } = await supabaseAdmin.from('invoices').update({ status: newStatus }).eq('id', local.id).eq('tenant_id', tenantId));
  }
  if (error) throw new Error(`Mise à jour du statut de la facture ${local.id} échouée: ${error.message}`);

  await recordInvoiceStatusEvent(supabaseAdmin, tenantId, {
    invoiceId: local.id, fromStatus: local.status, toStatus: newStatus, source: remote.source, kind,
    occurredAt: changedAt,
    detail: kind === 'cancelled' ? (remote.cancelDetail || `Facture annulée dans ${name}`)
      : kind === 'restored' ? `Annulation levée dans ${name}` : null,
  });
  return true;
}
