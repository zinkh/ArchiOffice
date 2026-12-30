// Export Excel de la TVA d'une année, à la charte du cabinet : récapitulatif par
// mois, puis le détail des honoraires et des achats (pièces à remettre au comptable).
import { FORMAT_EURO, ajouterFeuille, chargerLogo, enregistrerClasseur, nouveauClasseur } from './xlsxLetterhead';
import { fetchAgencySettings } from './pdfLetterhead';
import { arrondiCentime } from './invoiceTotals';
import { chiffresDuMois, tvaDeductible, type MoisTva, type RegimeTva } from './tvaMensuelle';

const FORMAT_EURO_ENTIER = '#,##0" €"';
const jour = (iso: string) => iso.slice(0, 10).split('-').reverse().join('/');
export const nomMois = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const euro = (header: string, numFmt = FORMAT_EURO) => ({ header, width: 15, align: 'right' as const, numFmt });

export async function exporterTva(annee: number, mois: MoisTva[], regime: RegimeTva): Promise<void> {
  const settings = await fetchAgencySettings();
  const [wb, logo] = await Promise.all([nouveauClasseur(), chargerLogo(settings)]);
  const commun = { settings, logo, title: `TVA ${annee}` };

  const recap = ajouterFeuille(wb, {
    ...commun, nom: 'Récapitulatif', subtitle: 'Récapitulatif par mois',
    infos: [regime === 'debits' ? 'TVA due à la facturation (option pour les débits).' : "TVA due à l'encaissement des honoraires.", "Montants arrondis à l'euro, comme sur la déclaration CA3."],
    colonnes: [
      { header: 'Mois', width: 18 }, euro('TVA collectée', FORMAT_EURO_ENTIER), euro('Immobilisations', FORMAT_EURO_ENTIER), euro('Autres achats', FORMAT_EURO_ENTIER),
      euro('Crédit reporté', FORMAT_EURO_ENTIER), euro('À verser', FORMAT_EURO_ENTIER), euro('Crédit à reporter', FORMAT_EURO_ENTIER), { header: 'Statut', width: 14, align: 'center' },
    ],
  });
  for (const m of mois) {
    const c = chiffresDuMois(m);
    recap.ligne([nomMois(m.mois), c.brute, c.deductibleImmobilisations, c.deductibleBiens, c.creditAnterieur, c.aPayer, c.creditReporte, m.declaration ? 'Déclarée' : '']);
  }
  const total = (f: (m: MoisTva) => number) => mois.reduce((s, m) => s + f(m), 0);
  recap.total(['Total', total(m => chiffresDuMois(m).brute), total(m => chiffresDuMois(m).deductibleImmobilisations), total(m => chiffresDuMois(m).deductibleBiens), null, total(m => chiffresDuMois(m).aPayer), null, null]);

  const ventes = ajouterFeuille(wb, {
    ...commun, nom: 'Honoraires', subtitle: 'TVA collectée',
    colonnes: [{ header: 'Date', width: 12 }, { header: 'Facture', width: 18 }, { header: 'Affaire', width: 40 }, { header: 'Taux', width: 9, align: 'right', numFmt: '0.##" %"' }, euro('Base HT'), euro('TVA'), euro('TTC')],
  });
  const achats = ajouterFeuille(wb, {
    ...commun, nom: 'Achats', subtitle: 'TVA déductible',
    colonnes: [{ header: 'Déduction', width: 12 }, { header: 'Pièce', width: 12 }, { header: 'Fournisseur', width: 28 }, { header: 'Libellé', width: 34 }, euro('Montant HT'), euro('TVA'), { header: 'Part déductible', width: 17, align: 'right', numFmt: '0.##" %"' }, euro('TVA déductible')],
  });
  for (const m of mois) {
    if (m.collectee.length) ventes.groupe(nomMois(m.mois));
    for (const l of m.collectee) for (const t of l.tranches) ventes.ligne([jour(l.date), l.numero, l.affaire, t.taux, t.base, t.tva, arrondiCentime(t.base + t.tva)]);
    if (m.achats.length) achats.groupe(nomMois(m.mois));
    for (const a of m.achats) achats.ligne([jour(a.date_deduction), jour(a.date_piece), a.fournisseur, a.libelle || a.categorie, a.montant_ht, a.montant_tva, a.taux_deduction, tvaDeductible(a)]);
  }
  await enregistrerClasseur(wb, `TVA_${annee}.xlsx`);
}
