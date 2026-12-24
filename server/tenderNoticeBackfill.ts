// Complète l'adresse du DCE et le mail de contact des annonces déjà en base, et des appels d'offres qui en sont issus :
// annonces relevées avant l'ajout des colonnes, ou arrivées d'abord par un flux RSS (qui ne les
// donne pas toujours) puis retrouvées dans un avis BOAMP ou TED, écarté comme doublon.
// Une valeur déjà présente, saisie ou lue, n'est jamais remplacée.
import { normalizeForKey, sameNotice, type DedupRow } from './tenderDedup';

const COLUMNS = ['dce_url', 'contact_email'] as const;
type Column = typeof COLUMNS[number];

export type NoticeRow = DedupRow & { title: string } & Partial<Record<Column, string | null>>;

/** Sans acheteur connu des deux côtés, un titre court (« Maîtrise d'œuvre ») ne suffit pas à reconnaître un avis. */
const MIN_TITLE_WITHOUT_BUYER = 40;

function isSameTender(row: NoticeRow, match: DedupRow): boolean {
  if (row.source_id === match.source_id && row.guid === match.guid) return true;
  if (!sameNotice(row, match)) return false;
  return !!(row.dedup_buyer && match.dedup_buyer) || normalizeForKey(row.title).length >= MIN_TITLE_WITHOUT_BUYER;
}

const CHUNK = 100;

async function backfillColumn(supabaseAdmin: any, tenantId: string, fetched: NoticeRow[], column: Column): Promise<void> {
  const withValue = fetched.filter(r => r[column] && r.dedup_key);
  const keys = [...new Set(withValue.map(r => r.dedup_key as string))];
  for (let i = 0; i < keys.length; i += CHUNK) {
    const { data, error } = await supabaseAdmin.from('tender_rss_matches')
      .select('id, source_id, guid, dedup_key, dedup_buyer, tender_id')
      .eq('tenant_id', tenantId).is(column, null).in('dedup_key', keys.slice(i, i + CHUNK));
    if (error) throw new Error(`Tender ${column} backfill lookup failed: ${error.message}`);
    for (const match of data || []) {
      // Plusieurs avis possibles pour cette annonce : on n'en choisit aucun.
      const values = new Set(withValue.filter(r => isSameTender(r, match)).map(r => r[column] as string));
      if (values.size !== 1) continue;
      const patch = { [column]: [...values][0] };
      if (match.tender_id) {
        const { error: te } = await supabaseAdmin.from('tenders').update(patch)
          .eq('tenant_id', tenantId).eq('id', match.tender_id).is(column, null);
        if (te) throw new Error(`Tender ${column} backfill failed: ${te.message}`);
      }
      const { error: me } = await supabaseAdmin.from('tender_rss_matches').update(patch)
        .eq('tenant_id', tenantId).eq('id', match.id);
      if (me) throw new Error(`Tender ${column} backfill failed: ${me.message}`);
    }
  }
}

export async function backfillNoticeFields(supabaseAdmin: any, tenantId: string, fetched: NoticeRow[]): Promise<void> {
  for (const column of COLUMNS) await backfillColumn(supabaseAdmin, tenantId, fetched, column);
}
