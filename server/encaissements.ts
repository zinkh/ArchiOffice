// Encaissements des factures (table invoice_payments, supabase/migrate_tva_mensuelle.sql).
//
// La TVA d'une prestation de services est due au mois de l'encaissement : il faut
// donc la DATE du paiement, que le statut « Payée » ne donne pas. Trois sources :
//   - statut : la facture vient d'être marquée payée ici, datée du jour ;
//   - zoho   : date et montant lus dans Zoho à la synchronisation ;
//   - manuel : saisi ou corrigé par une personne, jamais réécrit ensuite.
//
// Le suivi accompagne le changement de statut, il ne le conditionne pas : sur une
// instance sans la migration, la facture change de statut et l'échec est journalisé.
import { arrondiCentime, montantTtc } from '../src/lib/invoiceTotals';
import { isRateLimited, mapZohoStatus, zohoDate, ZOHO_MAX_PUSH_PER_RUN } from './zohoSync';
import { fetchAllRows } from './paginatedRead';

type Row = Record<string, any>;
const SEUIL = 0.02;

/** Date du jour à Paris (AAAA-MM-JJ) : à minuit passé, l'UTC est encore la veille. */
export const aujourdhuiParis = (now = new Date()): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);

const totalRecu = (lignes: Row[]) => arrondiCentime(lignes.reduce((s, l) => s + Number(l.montant_ttc || 0), 0));

/** Suit le passage à « Payée » (solde encaissé ce jour) ou le retour en arrière (retire ce solde automatique). */
export async function suivreStatutPaiement(supabaseAdmin: any, tenantId: string, facture: Row, ancienStatut: string | null | undefined): Promise<void> {
  if (!facture?.id || facture.status === ancienStatut) return;
  try {
    if (facture.status === 'Paid') {
      const { data, error } = await supabaseAdmin.from('invoice_payments').select('montant_ttc').eq('tenant_id', tenantId).eq('invoice_id', facture.id);
      if (error) throw error;
      const reste = arrondiCentime(montantTtc(facture) - totalRecu(data || []));
      if (Math.abs(reste) < SEUIL) return;
      const { error: insErr } = await supabaseAdmin.from('invoice_payments').insert({
        tenant_id: tenantId, invoice_id: facture.id, date_encaissement: aujourdhuiParis(), montant_ttc: reste, montant_tva: null, source: 'statut',
      });
      if (insErr) throw insErr;
    } else if (ancienStatut === 'Paid') {
      const { error } = await supabaseAdmin.from('invoice_payments').delete().eq('tenant_id', tenantId).eq('invoice_id', facture.id).eq('source', 'statut');
      if (error) throw error;
    }
  } catch (err: any) {
    console.warn('[invoice_payments] encaissement non enregistré :', err?.message || err);
  }
}

/** Montant réellement encaissé d'après le détail Zoho : un avoir imputé solde la facture sans rien encaisser. */
function recuZoho(detail: Row): number {
  if (detail.payment_made !== null && detail.payment_made !== undefined) return arrondiCentime(detail.payment_made);
  return arrondiCentime(Number(detail.total || 0) - Number(detail.balance || 0) - Number(detail.credits_applied || 0) - Number(detail.write_off_amount || 0));
}

/**
 * Reporte les paiements connus de Zoho. Zoho donne le total reçu et la date du
 * dernier paiement : l'écart avec ce qui est déjà enregistré ici devient un
 * encaissement à cette date. Rejouable sans doublon. Un appel de détail par
 * facture dont le reçu a changé, borné à chaque synchronisation.
 */
export async function synchroniserEncaissementsZoho(
  supabaseAdmin: any, tenantId: string, zohoInvoices: Row[], lireDetail: (id: string) => Promise<Row | null>,
): Promise<{ ajoutes: number; restants: number; erreurs: string[] }> {
  const bilan = { ajoutes: 0, restants: 0, erreurs: [] as string[] };
  let locales: Row[]; let paiements: Row[];
  try {
    [locales, paiements] = await Promise.all([
      fetchAllRows(() => supabaseAdmin.from('invoices').select('id, zoho_invoice_id, tax_amount').eq('tenant_id', tenantId).not('zoho_invoice_id', 'is', null).order('id')),
      fetchAllRows(() => supabaseAdmin.from('invoice_payments').select('id, invoice_id, montant_ttc, date_encaissement, source').eq('tenant_id', tenantId).order('id')),
    ]);
  } catch (err: any) {
    console.warn('[invoice_payments] synchronisation des encaissements impossible :', err?.message || err);
    return bilan;
  }
  const parZohoId = new Map(locales.map(l => [l.zoho_invoice_id, l]));
  let appels = 0;
  for (const z of zohoInvoices) {
    const locale = parZohoId.get(z.invoice_id);
    const statut = mapZohoStatus(z.status);
    if (!locale || !statut || statut === 'Draft' || statut === 'Cancelled') continue;
    const connus = paiements.filter(p => p.invoice_id === locale.id);
    const deja = totalRecu(connus);
    const recuListe = z.balance !== null && z.balance !== undefined ? arrondiCentime(Number(z.total || 0) - Number(z.balance)) : (statut === 'Paid' ? arrondiCentime(z.total) : 0);
    const provisoire = connus.length === 1 && connus[0].source === 'statut' ? connus[0] : null;
    if (!provisoire && Math.abs(recuListe - deja) < SEUIL) continue;
    if (!provisoire && recuListe <= 0) continue;
    if (appels >= ZOHO_MAX_PUSH_PER_RUN) { bilan.restants++; continue; }
    appels++;
    try {
      const detail = await lireDetail(z.invoice_id);
      const date = zohoDate(detail?.last_payment_date) || zohoDate(z.last_payment_date);
      // Sans date connue, rien n'est inventé : la facture reste à compléter dans l'écran TVA.
      if (!detail || !date) continue;
      const recu = recuZoho(detail);
      const total = Number(detail.total ?? z.total ?? 0);
      const tvaZoho = Number(detail.tax_total || 0);
      // Facture importée sans sa TVA (TTC enregistré en HT) : celle de Zoho sert de référence.
      const tva = (montant: number) => (!Number(locale.tax_amount) && tvaZoho && total ? arrondiCentime(tvaZoho * montant / total) : null);
      if (provisoire && Math.abs(recu - deja) < SEUIL) {
        const { error } = await supabaseAdmin.from('invoice_payments').update({ date_encaissement: date, montant_tva: tva(deja), source: 'zoho' }).eq('id', provisoire.id).eq('tenant_id', tenantId);
        if (error) throw error;
        continue;
      }
      const reste = arrondiCentime(recu - deja);
      if (reste < SEUIL) continue;
      const { error } = await supabaseAdmin.from('invoice_payments').insert({
        tenant_id: tenantId, invoice_id: locale.id, date_encaissement: date, montant_ttc: reste, montant_tva: tva(reste), source: 'zoho',
      });
      if (error) throw error;
      bilan.ajoutes++;
    } catch (err: any) {
      if (err?.rateLimited || isRateLimited(err?.response?.status, err?.response?.data)) {
        bilan.erreurs.push('Limite de requêtes Zoho atteinte pendant la lecture des paiements. Relancez la synchronisation dans quelques minutes.');
        break;
      }
      bilan.erreurs.push(`Paiement non lu (${z.invoice_number || z.invoice_id}): ${err?.response?.data?.message || err?.message}`);
    }
  }
  return bilan;
}
