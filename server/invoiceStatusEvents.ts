// Historique des statuts d'une facture (supabase/migrate_invoice_cancellation.sql).
//
// Écrit par la synchro Zoho (Invoice et Books), par l'annulation depuis
// ArchiOffice et par la création d'un avoir ou d'une facture rectificative ;
// lu par GET /api/invoices/:id/history (notes d'honoraires, page Factures).
//
// Best effort : l'historique accompagne le changement de statut, il ne le
// conditionne pas. Une instance qui n'a pas joué la migration (table absente)
// garde un changement de statut correct, simplement sans trace ; l'échec est
// journalisé, jamais avalé en silence.

export type InvoiceEventSource = 'zoho_invoice' | 'zoho_books' | 'archioffice';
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
