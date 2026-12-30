// Montants échangés avec Zoho et Odoo. Trois règles :
//   1. le HT importé vient du HT de l'outil, jamais du TTC faute de mieux ;
//   2. une ligne envoyée porte la TVA de la facture, désignée par
//      l'identifiant de taxe de l'outil (Zoho et Odoo ne l'appliquent pas
//      d'après un simple pourcentage) ;
//   3. un total différent de part et d'autre est dit, jamais tu.
import { montantsDesLignes, montantsDuHt, tauxTvaOu } from '../src/lib/invoiceTotals';

const euros = (n: number) => `${n.toFixed(2).replace('.', ',')} €`;
const memeTaux = (a: unknown, b: number) => a !== null && a !== undefined && a !== '' && Math.abs(Number(a) - b) < 0.001;

const TAXES_ZOHO_ILLISIBLES = 'Les taux de TVA de Zoho n\'ont pas pu être lus : rien n\'a été envoyé, la pièce y serait sans TVA. '
  + 'Relancez l\'envoi ; si ce message revient, déconnectez puis reconnectez Zoho dans les Paramètres.';

/** TTC attendu d'une facture locale, d'après ses lignes, à défaut son HT et son taux. */
function ttcAttendu(inv: any): number {
  const items = inv?.items ?? [];
  return items.length
    ? montantsDesLignes(items, tauxTvaOu(inv?.vat_rate)).gross
    : montantsDuHt(inv?.amount, inv?.vat_rate).gross;
}

/** Message quand l'outil n'a pas calculé le même TTC que nous ; null sinon ou si son total est inconnu. */
export function ecartTtc(inv: any, totalExterne: unknown, outil: string): string | null {
  if (totalExterne === null || totalExterne === undefined || totalExterne === '') return null;
  const externe = Math.abs(Number(totalExterne));
  const attendu = Math.abs(ttcAttendu(inv));
  // Quelques centimes : l'outil peut arrondir la TVA ligne par ligne.
  if (!Number.isFinite(externe) || Math.abs(externe - attendu) <= 0.05) return null;
  return `Total différent dans ${outil} : ${euros(externe)} TTC au lieu de ${euros(attendu)}. Vérifiez la TVA de cette facture dans ${outil} avant de l'envoyer.`;
}

/**
 * Lignes Zoho avec leur `tax_id`. `taxes` vaut null quand la liste n'a pas pu
 * être lue (connexion autorisée avant l'ajout du droit de lecture des
 * réglages, panne). Sans `tax_id`, Zoho ignore le pourcentage et crée la
 * facture hors TVA : l'envoi s'arrête donc dès qu'une ligne porte de la TVA,
 * que la liste soit illisible ou que le taux y manque.
 */
export function lignesAvecTaxeZoho(lignes: any[], taxes: any[] | null): any[] {
  if (!taxes) {
    if (lignes.some(ligne => Number(ligne.tax_percentage) > 0)) throw new Error(TAXES_ZOHO_ILLISIBLES);
    return lignes;
  }
  return lignes.map(ligne => {
    const taux = Number(ligne.tax_percentage) || 0;
    const taxe = taxes.find(t => t?.tax_id && memeTaux(t.tax_percentage, taux));
    if (!taxe && taux > 0) throw new Error(`Aucune taxe à ${taux} % dans Zoho : créez-la dans les réglages de Zoho, puis relancez l'envoi.`);
    return taxe ? { ...ligne, tax_id: taxe.tax_id } : ligne;
  });
}

/**
 * La liste des factures de Zoho ne donne que le TTC (`total`). Le HT et la TVA
 * se lisent dans le détail ; sans eux la facture n'est pas importée.
 */
export async function avecMontantsZoho(zohoInv: any, lireDetail: () => Promise<any>): Promise<any> {
  if (zohoInv?.sub_total != null || zohoInv?.tax_total != null) return zohoInv;
  const detail = await lireDetail();
  if (detail?.sub_total == null && detail?.tax_total == null) {
    throw new Error('montant HT illisible dans Zoho, facture non importée. Relancez la synchronisation.');
  }
  return { ...zohoInv, sub_total: detail.sub_total, tax_total: detail.tax_total, total: detail.total ?? zohoInv.total };
}

type OdooRpc = (model: string, method: string, args: any[], kwargs?: any) => Promise<any>;

/** Lignes d'une facture ou d'un avoir (montants positifs) pour Odoo, TVA comprise. */
export async function lignesOdoo(rpc: OdooRpc, inv: any, opts: { avoir?: boolean } = {}): Promise<any[]> {
  const items = inv.items?.length ? inv.items : inv.invoice_items ?? [];
  const montant = (v: unknown) => (opts.avoir ? Math.abs(Number(v) || 0) : Number(v) || 0);
  const tauxFacture = tauxTvaOu(inv.vat_rate);
  const lignes = items.length
    ? items.map((it: any) => ({
        name: it.description ?? (opts.avoir ? 'Avoir' : 'Prestation'), quantity: it.quantity ?? 1,
        price_unit: montant(it.unit_price ?? it.amount), taux: tauxTvaOu(it.vat_rate, tauxFacture),
      }))
    : [{ name: inv.description ?? (opts.avoir ? 'Avoir' : 'Honoraires'), quantity: 1, price_unit: montant(inv.amount), taux: tauxFacture }];

  const taxeParTaux = new Map<number, number>();
  for (const taux of new Set<number>(lignes.map((l: any) => l.taux).filter((t: number) => t > 0))) {
    const taxes = await rpc('account.tax', 'search_read',
      [[['type_tax_use', '=', 'sale'], ['amount_type', '=', 'percent'], ['amount', '=', taux]]],
      { fields: ['id', 'name', 'amount', 'price_include'] });
    // Prix saisis HT : une taxe « prix TTC » fausserait la base.
    const taxe = (taxes ?? []).find((t: any) => !t.price_include);
    if (!taxe) throw new Error(`Aucune taxe de vente à ${taux} % (prix hors taxe) dans Odoo : créez-la, puis relancez l'envoi.`);
    taxeParTaux.set(taux, taxe.id);
  }
  return lignes.map(({ taux, ...ligne }: any) =>
    ([0, 0, { ...ligne, tax_ids: taxeParTaux.has(taux) ? [[6, 0, [taxeParTaux.get(taux)]]] : [] }]));
}
