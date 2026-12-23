// Complète l'adresse du DCE des annonces déjà en base, et des appels d'offres qui en sont issus :
// annonces relevées avant l'ajout de la colonne, ou arrivées d'abord par un flux RSS (qui ne donne
// pas cette adresse) puis retrouvées dans un avis BOAMP ou TED, écarté comme doublon.
// Une adresse déjà présente, saisie ou lue, n'est jamais remplacée.
import { normalizeForKey, sameNotice, type DedupRow } from './tenderDedup';

export type DceRow = DedupRow & { title: string; dce_url?: string | null };

/** Sans acheteur connu des deux côtés, un titre court (« Maîtrise d'œuvre ») ne suffit pas à reconnaître un avis. */
const MIN_TITLE_WITHOUT_BUYER = 40;

function isSameTender(row: DceRow, match: DedupRow): boolean {
  if (row.source_id === match.source_id && row.guid === match.guid) return true;
  if (!sameNotice(row, match)) return false;
  return !!(row.dedup_buyer && match.dedup_buyer) || normalizeForKey(row.title).length >= MIN_TITLE_WITHOUT_BUYER;
}

const CHUNK = 100;

export async function backfillDceUrls(supabaseAdmin: any, tenantId: string, fetched: DceRow[]): Promise<void> {
  const withUrl = fetched.filter(r => r.dce_url && r.dedup_key);
  const keys = [...new Set(withUrl.map(r => r.dedup_key as string))];
  for (let i = 0; i < keys.length; i += CHUNK) {
    const { data, error } = await supabaseAdmin.from('tender_rss_matches')
      .select('id, source_id, guid, dedup_key, dedup_buyer, tender_id')
      .eq('tenant_id', tenantId).is('dce_url', null).in('dedup_key', keys.slice(i, i + CHUNK));
    if (error) throw new Error(`DCE backfill lookup failed: ${error.message}`);
    for (const match of data || []) {
      // Plusieurs avis possibles pour cette annonce : on n'en choisit aucun.
      const urls = new Set(withUrl.filter(r => isSameTender(r, match)).map(r => r.dce_url as string));
      if (urls.size !== 1) continue;
      const [dce_url] = urls;
      if (match.tender_id) {
        const { error: te } = await supabaseAdmin.from('tenders').update({ dce_url })
          .eq('tenant_id', tenantId).eq('id', match.tender_id).is('dce_url', null);
        if (te) throw new Error(`DCE backfill failed: ${te.message}`);
      }
      const { error: me } = await supabaseAdmin.from('tender_rss_matches').update({ dce_url })
        .eq('tenant_id', tenantId).eq('id', match.id);
      if (me) throw new Error(`DCE backfill failed: ${me.message}`);
    }
  }
}
