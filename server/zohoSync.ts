// Shared by the Zoho Invoice and Zoho Books sync routes (server/routes/
// zohoInvoice.ts, zohoBooks.ts). Both write the SAME `invoices` rows, so the
// pieces that decide what lands in the database — the status vocabulary and the
// invoice→Zoho payload mapping — have to live in one place. They didn't: Books
// mapped Zoho statuses to lowercase ('paid', 'sent', ...) while Invoice mapped
// them to the capitalized values the app actually uses, so whichever
// integration synced last decided whether `invoices.status` was readable.

import { recordInvoiceStatusEvent, type InvoiceEventSource } from './invoiceStatusEvents';

/** The only values `invoices.status` is allowed to hold — see Invoice in src/types.ts. */
export type InvoiceStatus = 'Draft' | 'Sent' | 'Paid' | 'Overdue' | 'Cancelled';

// Zoho's own invoice statuses, across both products. Anything unmapped (and
// Zoho adds statuses over time) returns null, which callers treat as "leave the
// local status alone" rather than guessing.
const ZOHO_STATUS: Record<string, InvoiceStatus> = {
  draft: 'Draft',
  sent: 'Sent',
  viewed: 'Sent',
  paid: 'Paid',
  paidthroughretainer: 'Paid',
  overdue: 'Overdue',
  partially_paid: 'Sent',
  unpaid: 'Sent',
  // Une facture annulée (« void ») dans Zoho est annulée dans ArchiOffice.
  // Elle était traduite en 'Draft' faute de statut dédié : la facture
  // redevenait un brouillon, sans date ni trace de l'annulation (voir
  // supabase/migrate_invoice_cancellation.sql).
  void: 'Cancelled',
};

export function mapZohoStatus(zohoStatus: string | undefined): InvoiceStatus | null {
  if (!zohoStatus) return null;
  const key = String(zohoStatus).toLowerCase();
  // hasOwn, not a bare lookup: a Zoho status of "constructor" or "toString"
  // would otherwise resolve against Object.prototype and pass the null check.
  return Object.prototype.hasOwnProperty.call(ZOHO_STATUS, key) ? ZOHO_STATUS[key] : null;
}

// Zoho's APIs have no timeout of their own, and neither does Node's fetch. An
// unbounded call here holds the whole sync request open past the client's
// deadline, which is what a stalled "Synchroniser" looks like to the user.
export const ZOHO_TIMEOUT_MS = 15_000;

// A sync runs inside one HTTP request the browser is waiting on, and each push
// costs 1-3 Zoho calls. Cap the work per run so a large backlog drains over
// several syncs instead of blowing the client's deadline; each pushed invoice
// is persisted as it goes, so the next run resumes where this one stopped.
export const ZOHO_MAX_PUSH_PER_RUN = 40;

// Zoho paginates at 200/page. The cap keeps a runaway/looping page_context from
// spinning forever — 25 pages is 5 000 invoices, well past any real tenant.
export const ZOHO_PAGE_SIZE = 200;
export const ZOHO_MAX_PULL_PAGES = 25;

/** Zoho wants plain YYYY-MM-DD; our columns hold either that or a full ISO timestamp. */
export function zohoDate(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value) return undefined;
  return value.split('T')[0];
}

/**
 * Repère d'affaire d'une facture, transmis jusqu'à la construction de
 * l'article Zoho de chaque ligne (server/routes/{zohoInvoice,zohoBooks}.ts) —
 * numéro et nom d'affaire dans le NOM de l'article (directement visibles
 * dans la liste des articles de Zoho), adresse dans sa description. Une
 * facture sans projet (facture générale, ou antérieure à `client_id`) n'a
 * pas de numéro d'affaire à indiquer : `zohoItemIdentity()` retombe alors sur
 * le seul intitulé de la ligne, comme avant l'introduction des articles.
 */
export interface ZohoAffaireInfo {
  projectCode?: string | null;
  projectName?: string | null;
  projectAddress?: string | null;
}

/**
 * Nom et description de l'article Zoho pour une ligne de facture donnée.
 * Le numéro/nom d'affaire vit dans le NOM plutôt que dans la seule
 * description : Zoho exige un nom d'article unique par organisation, et
 * l'utilisateur veut ce repère visible d'un coup d'œil dans la liste des
 * articles — pas seulement en ouvrant la fiche. Une même ligne (même
 * intitulé) réutilisée sur une même affaire (un second acompte, par exemple)
 * retrouve donc le même article plutôt que d'en créer un nouveau à chaque
 * facture (voir getOrCreateZohoItem/getOrCreateZohoBooksItem).
 */
export function zohoItemIdentity(lineDescription: string | undefined, affaire: ZohoAffaireInfo | undefined): { name: string; description?: string } {
  const base = lineDescription || 'Honoraires';
  const affaireLabel = [affaire?.projectCode, affaire?.projectName].filter(Boolean).join(' ');
  return {
    name: affaireLabel ? `${base} — ${affaireLabel}` : base,
    description: affaire?.projectAddress || undefined,
  };
}

/** Phases d'un acompte : `phases`, à défaut la phase unique des factures antérieures au modèle multi-phases. */
function effectivePhases(inv: any): { phase_name: string; avancement_pct: number; montant_phase: number }[] {
  if (Array.isArray(inv?.phases) && inv.phases.length) return inv.phases;
  if (inv?.mission_name) return [{ phase_name: inv.mission_name, avancement_pct: inv.advancement_pct || 0, montant_phase: inv.amount || 0 }];
  return [];
}

/** Montant en euros avec une espace ordinaire : l'espace fine insécable de fr-FR s'affiche mal chez Zoho. */
function plainEuros(amount: number, currency = 'EUR'): string {
  return new Intl.NumberFormat('fr-FR', { style: 'currency', currency }).format(Number(amount) || 0).replace(/[\u202F\u00A0]/g, ' ');
}

/**
 * Le texte « Avancement par phase » de l'aperçu de la facture (acompte),
 * tel qu'il doit figurer dans le détail de l'article chez Zoho. Vide pour une
 * facture qui n'est pas un acompte ou sans phase.
 */
export function zohoPhasesText(inv: any): string {
  if (inv?.invoice_type !== 'acompte') return '';
  const phases = effectivePhases(inv);
  if (!phases.length) return '';
  const currency = typeof inv?.currency === 'string' && inv.currency ? inv.currency : 'EUR';
  return [
    'Avancement par phase :',
    ...phases.map(p => `${p.phase_name} : ${p.avancement_pct}% d'avancement, ${plainEuros(p.montant_phase, currency)}`),
  ].join('\n');
}

/**
 * Line items for a Zoho invoice payload, from our own invoice row. Falls back
 * to a single line carrying the invoice total when the row has no itemised
 * breakdown.
 *
 * Pour un acompte, la DESCRIPTION de la première ligne (le détail de
 * l'article chez Zoho) devient : l'intitulé de l'opération, son adresse, puis
 * l'avancement par phase, une information par ligne. L'intitulé de la ligne
 * de facture n'y est pas répété : il reste dans son `name`. Ce bloc décrit la
 * facture, pas chaque ligne, d'où la première seulement ; et jamais dans le
 * `name`, qui identifie l'article Zoho (voir zohoItemIdentity) et ne doit pas
 * changer d'une facture à l'autre.
 */
export function zohoLineItems(inv: any, affaire?: ZohoAffaireInfo): any[] {
  const items = Array.isArray(inv?.items) ? inv.items : [];
  const lines = items.length
    ? items.map((item: any) => ({
        name: item.description || 'Honoraires',
        description: item.description || '',
        quantity: item.quantity || 1,
        rate: item.unit_price ?? item.amount ?? 0,
        tax_percentage: item.vat_rate || 0,
      }))
    : [{
        name: inv?.description || 'Honoraires',
        description: inv?.description || '',
        quantity: 1,
        rate: inv?.amount || 0,
        tax_percentage: inv?.vat_rate || 0,
      }];
  const phases = zohoPhasesText(inv);
  if (phases) {
    const detail = [affaire?.projectName, affaire?.projectAddress, phases].map(v => (v || '').trim()).filter(Boolean).join('\n');
    lines[0] = { ...lines[0], description: detail };
  }
  return lines;
}

/**
 * Local invoices for a batch of Zoho ids, keyed by zoho_invoice_id.
 *
 * The pull loops used to run one tenant-scoped query per invoice returned by
 * Zoho — 200 serial round trips for a single page, each with a `.single()` that
 * raised PGRST116 for every Zoho invoice with no local counterpart (the common
 * case). One `.in(...)` replaces the lot.
 */
export async function localInvoicesByZohoId(
  supabaseAdmin: any,
  tenantId: string,
  zohoIds: string[],
): Promise<Map<string, { id: string; status: string }>> {
  const byZohoId = new Map<string, { id: string; status: string }>();
  const ids = zohoIds.filter(Boolean);
  if (!ids.length) return byZohoId;

  // Chunked: a very large `.in(...)` list can outgrow PostgREST's URL limit.
  for (let i = 0; i < ids.length; i += ZOHO_PAGE_SIZE) {
    const { data, error } = await supabaseAdmin
      .from('invoices')
      .select('id, status, zoho_invoice_id')
      .eq('tenant_id', tenantId)
      .in('zoho_invoice_id', ids.slice(i, i + ZOHO_PAGE_SIZE));
    // Throw rather than treat a failed query as "nothing matched". Ignoring
    // `error` here is what let a missing zoho_invoice_id column (PostgREST 400
    // on every request) masquerade as an empty result, so the sync reported a
    // cheerful "0 envoyées, 0 importées" while doing nothing at all.
    if (error) throw new Error(`Lecture des factures locales échouée: ${error.message}`);
    for (const row of (data || [])) {
      if (row?.zoho_invoice_id) byZohoId.set(row.zoho_invoice_id, { id: row.id, status: row.status });
    }
  }
  return byZohoId;
}

/**
 * Signale les factures locales dont le pendant Zoho a disparu (supprimé côté
 * Zoho) — voir supabase/migrate_invoice_zoho_deleted.sql. Ne supprime jamais
 * rien localement : une facture déjà numérotée doit rester dans la séquence
 * légale, seul un humain doit décider quoi en faire.
 *
 * `seenZohoIds` doit couvrir la liste ENTIÈRE renvoyée par Zoho pour cet
 * appel — un appelant qui n'a récupéré qu'une partie des pages (plafond
 * ZOHO_MAX_PULL_PAGES atteint) doit s'abstenir d'appeler cette fonction :
 * un id absent de la page fournie n'est pas forcément supprimé, seulement
 * pas encore lu.
 */
export async function flagInvoicesDeletedUpstream(
  supabaseAdmin: any,
  tenantId: string,
  seenZohoIds: string[],
): Promise<number> {
  const seen = new Set(seenZohoIds.filter(Boolean));
  const { data: linked, error } = await supabaseAdmin
    .from('invoices')
    .select('id, zoho_invoice_id')
    .eq('tenant_id', tenantId)
    .not('zoho_invoice_id', 'is', null)
    .is('accounting_deleted_at', null);
  if (error) throw new Error(`Lecture des factures liées à Zoho échouée: ${error.message}`);

  const missingIds = (linked || [])
    .filter((row: any) => row.zoho_invoice_id && !seen.has(row.zoho_invoice_id))
    .map((row: any) => row.id);
  if (!missingIds.length) return 0;

  const now = new Date().toISOString();
  for (let i = 0; i < missingIds.length; i += ZOHO_PAGE_SIZE) {
    const { error: updErr } = await supabaseAdmin
      .from('invoices')
      .update({ accounting_deleted_at: now })
      .eq('tenant_id', tenantId)
      .in('id', missingIds.slice(i, i + ZOHO_PAGE_SIZE));
    if (updErr) throw new Error(`Marquage des factures supprimées côté Zoho échoué: ${updErr.message}`);
  }
  return missingIds.length;
}

/**
 * A local `invoices` row built from a Zoho invoice that ArchiOffice has never
 * seen. Zoho's list payload is the only source here — fetching each invoice's
 * detail would cost one API call per invoice — so the untaxed/tax split falls
 * back to the total when Zoho only returns that.
 *
 * Zoho's own invoice_number is kept deliberately: this is the same legal
 * document, and re-numbering it through getNextDocNumber would both duplicate a
 * reference that already exists and break the sequential numbering the local
 * series guarantees. project_id stays null — Zoho has a customer, not one of
 * our projects, and guessing the link would be worse than leaving it unset.
 * client_id, unlike project_id, IS resolved (see the `clientId` param):
 * unlike a project, a Zoho customer maps onto exactly the same kind of
 * entity as a `contacts` row, so there's a real match/create to attempt
 * rather than a guess to avoid — see resolveOrCreateContactFromExternal in
 * server/invoiceClientContact.ts.
 */
/**
 * Zoho affiche un libellé (« Brouillon », « Draft »…) à la place du numéro d'une
 * facture non numérotée. Ce n'est pas un numéro légal : le garder tel quel
 * faisait échouer l'import du second brouillon sur l'index unique
 * `idx_invoices_tenant_invoice_number`. Renvoie null pour ces libellés.
 */
export function zohoRealInvoiceNumber(raw: unknown): string | null {
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (!value) return null;
  if (/^(brouillon|draft|entwurf|borrador|bozza|concept|-+)$/i.test(value)) return null;
  return value;
}

export function zohoInvoiceToLocalRow(
  zohoInv: any, tenantId: string, clientId: string | null = null, source: InvoiceEventSource = 'zoho_invoice',
): Record<string, unknown> {
  const total = Number(zohoInv?.total ?? 0);
  const untaxed = zohoInv?.sub_total != null ? Number(zohoInv.sub_total) : null;
  const tax = zohoInv?.tax_total != null
    ? Number(zohoInv.tax_total)
    : (untaxed != null ? Number((total - untaxed).toFixed(2)) : 0);

  return {
    id: crypto.randomUUID(),
    tenant_id: tenantId,
    zoho_invoice_id: zohoInv.invoice_id,
    invoice_number: zohoRealInvoiceNumber(zohoInv.invoice_number),
    project_id: null,
    // The Maître d'Ouvrage this invoice is billed to — resolved by the
    // caller (server/routes/zohoInvoice.ts, zohoBooks.ts) via
    // resolveOrCreateContactFromExternal before this row is built, since
    // that resolution needs DB round trips this pure mapping function
    // shouldn't make. Still null when the caller couldn't identify a
    // customer at all (no name and no email on the Zoho side).
    client_id: clientId,
    amount: untaxed ?? total,
    tax_amount: tax,
    total_amount: total,
    status: mapZohoStatus(zohoInv.status) ?? 'Draft',
    issue_date: zohoDate(zohoInv.date) ?? null,
    due_date: zohoDate(zohoInv.due_date) ?? null,
    description: zohoInv.customer_name || '',
    created_at: new Date().toISOString(),
    invoice_type: 'standard',
    // Facture déjà annulée chez Zoho au moment de son import : la trace de
    // l'annulation arrive avec elle (colonnes posées seulement dans ce cas,
    // pour ne pas faire échouer l'import courant sur une instance non migrée).
    ...(mapZohoStatus(zohoInv.status) === 'Cancelled'
      ? { cancelled_at: zohoTimestamp(zohoInv.last_modified_time) || new Date().toISOString(), cancelled_source: source }
      : {}),
  };
}

/**
 * True when Zoho is rate-limiting us. Zoho's per-minute cap is easy to hit on a
 * first sync of a large backlog; the callers stop the run and report what's
 * left rather than hammering a limiter that only opens on a timer anyway.
 */
export function isRateLimited(status: number | undefined, body?: any): boolean {
  return status === 429 || body?.code === 1301;
}

/**
 * Applique à la facture locale le statut que Zoho lui donne, avec la trace de
 * l'annulation (date, origine) et l'historique (invoice_status_events).
 * Partagé par les synchros Zoho Invoice et Zoho Books.
 *
 * - Zoho `void` : la facture passe à 'Cancelled', `cancelled_at` vaut la date
 *   de dernière modification connue chez Zoho (à défaut maintenant).
 * - Facture annulée localement que Zoho ne donne plus pour annulée (« Convertir
 *   en brouillon » après une annulation, côté Zoho) : le statut Zoho fait foi,
 *   l'annulation est levée et l'historique le dit.
 * - Statut Zoho inconnu : rien ne change.
 *
 * Renvoie true si la ligne locale a été modifiée.
 */
export async function applyZohoStatusToLocal(
  supabaseAdmin: any,
  tenantId: string,
  local: { id: string; status: string },
  zohoInv: any,
  source: InvoiceEventSource,
): Promise<boolean> {
  const newStatus = mapZohoStatus(zohoInv?.status);
  if (!newStatus || newStatus === local.status) return false;
  const zohoChangedAt = zohoTimestamp(zohoInv?.last_modified_time) || new Date().toISOString();

  const patch: Record<string, unknown> = { status: newStatus };
  let kind: 'status' | 'cancelled' | 'restored' = 'status';
  if (newStatus === 'Cancelled') {
    kind = 'cancelled';
    patch.cancelled_at = zohoChangedAt;
    patch.cancelled_source = source;
  } else if (local.status === 'Cancelled') {
    kind = 'restored';
    patch.cancelled_at = null;
    patch.cancelled_source = null;
    patch.cancellation_reason = null;
  }

  let { error } = await supabaseAdmin.from('invoices').update(patch).eq('id', local.id).eq('tenant_id', tenantId);
  if (error && kind !== 'status') {
    // Instance sans la migration (colonnes cancelled_* absentes) : le statut
    // passe quand même, c'est lui que la synchro doit garder fidèle à Zoho.
    console.warn('[zoho sync] colonnes d\'annulation absentes, statut seul :', error.message);
    ({ error } = await supabaseAdmin.from('invoices').update({ status: newStatus }).eq('id', local.id).eq('tenant_id', tenantId));
  }
  if (error) throw new Error(`Mise à jour du statut de la facture ${local.id} échouée: ${error.message}`);

  await recordInvoiceStatusEvent(supabaseAdmin, tenantId, {
    invoiceId: local.id, fromStatus: local.status, toStatus: newStatus, source, kind,
    occurredAt: zohoChangedAt,
    detail: kind === 'cancelled' ? 'Facture annulée dans Zoho' : kind === 'restored' ? 'Annulation levée dans Zoho' : null,
  });
  return true;
}

/** Date ISO depuis un horodatage Zoho (« 2026-12-18T10:12:03+0100 ») ; null si illisible. */
export function zohoTimestamp(value: unknown): string | null {
  if (typeof value !== 'string' || !value) return null;
  const normalized = value.replace(/([+-]\d{2})(\d{2})$/, '$1:$2');
  const time = Date.parse(normalized);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}
