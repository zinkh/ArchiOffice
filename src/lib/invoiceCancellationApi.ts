// Client des routes d'annulation, d'avoir, de facture rectificative et
// d'historique d'une facture (server/routes/invoiceCancellation.ts).

export interface InvoiceChainItem {
  id: string;
  invoice_number: string | null;
  status: string;
  invoice_type: string | null;
  issue_date: string | null;
  total_amount: number | null;
  amount: number | null;
  cancelled_at: string | null;
  cancelled_source: string | null;
  cancellation_reason: string | null;
  corrects_invoice_id: string | null;
  created_at: string | null;
}

export interface InvoiceStatusEvent {
  id: string;
  invoice_id: string;
  from_status: string | null;
  to_status: string;
  source: 'zoho_invoice' | 'zoho_books' | 'odoo' | 'archioffice';
  kind: 'status' | 'cancelled' | 'restored' | 'avoir' | 'rectificative';
  related_invoice_id: string | null;
  detail: string | null;
  occurred_at: string;
}

export interface InvoiceHistory {
  chain: InvoiceChainItem[];
  events: InvoiceStatusEvent[];
}

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const err = new Error(body?.error || `Erreur ${res.status}`) as Error & { code?: string; invoiceId?: string };
    err.code = body?.code;
    err.invoiceId = body?.invoice_id;
    throw err;
  }
  return body as T;
}

const post = (url: string, body?: unknown) => call<any>(url, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}),
});

export const cancelInvoice = (id: string, reason?: string) => post(`/api/invoices/${encodeURIComponent(id)}/cancel`, { reason });
export const createAvoir = (id: string, reason?: string) => post(`/api/invoices/${encodeURIComponent(id)}/avoir`, { reason });
export const createRectificative = (id: string) => post(`/api/invoices/${encodeURIComponent(id)}/rectificative`);
export const fetchInvoiceHistory = (id: string) => call<InvoiceHistory>(`/api/invoices/${encodeURIComponent(id)}/history`);

/** Libellé de l'origine d'une annulation ou d'un changement de statut. */
export function sourceLabel(source: string | null | undefined): string {
  if (source === 'zoho_invoice') return 'Zoho Invoice';
  if (source === 'zoho_books') return 'Zoho Books';
  if (source === 'odoo') return 'Odoo';
  return 'ArchiOffice';
}
