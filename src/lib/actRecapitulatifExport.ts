// ── Exports du récapitulatif du RAO (PDF et Excel) ───────────────────────────────────────────────────────────
// Charte du cabinet (en-tête avec logo, nuances de gris, pied de page avec adresse, pagination « P1|2 »).
// Aucun calcul ici : tout vient de `construireRecapitulatif` (src/lib/actRecapitulatif.ts), la source unique.
import type { AgencySettings } from './proposalExport';
import { drawAgencyHeader, drawAgencyFooters, loadLogoDataUrl, tableauGris, TABLEAU_GRIS } from './pdfLetterhead';
import {
  ajouterFeuille, chargerLogo, enregistrerClasseur, nouveauClasseur, FORMAT_EURO, type Cellule, type Colonne,
} from './xlsxLetterhead';
import { LIBELLES_STATUT_LOT, LIBELLES_STATUT_OFFRE, type Recapitulatif } from './actRecapitulatif';

/** L'espace fine insécable (U+202F) n'existe pas dans les polices standard de jsPDF : elle s'y affiche « / ». */
const euros = (n: number | null | undefined) =>
  n == null ? '—' : new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(n).replace(/[  ]/g, ' ');
const pourcent = (n: number | null | undefined) => (n == null ? '—' : `${n > 0 ? '+' : ''}${n.toLocaleString('fr-FR')} %`);
const nomFichier = (s: string) => s.replace(/[^\p{L}\p{N}]+/gu, '_').replace(/^_|_$/g, '');

export async function genererRecapitulatifPDF(r: Recapitulatif, projectName: string, settings: AgencySettings = {}): Promise<void> {
  const [{ default: jsPDF }, { default: autoTable }, logo] = await Promise.all([
    import('jspdf'), import('jspdf-autotable'), loadLogoDataUrl(settings.logoUrl),
  ]);
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const margin = 10;
  const lettre = { title: 'Récapitulatif du rapport d\'analyse des offres', subtitle: projectName, margin, logo };
  const y = drawAgencyHeader(doc, settings, lettre);

  autoTable(doc, {
    ...tableauGris(margin), startY: y,
    head: [['Lot', 'Statut', 'Entreprise retenue', 'Estimation HT', 'Montant retenu HT', 'Écart', 'Offres', 'Irrégulières']],
    body: r.lignes.map(l => [
      l.lot, LIBELLES_STATUT_LOT[l.statut], l.retenue ? `${l.retenue.nom}${l.retenue.directe ? ' (désignée sans offre)' : ''}` : '—',
      euros(l.estimationHT), euros(l.retenue?.montantHT),
      l.ecartEstimationEuros == null ? '—' : `${euros(l.ecartEstimationEuros)}\n${pourcent(l.ecartEstimationPct)}`,
      String(l.nbOffres), String(l.nbIrregulieres),
    ]),
    foot: [[
      `Total retenu (${r.lotsAttribues} lot${r.lotsAttribues > 1 ? 's' : ''} sur ${r.totalLots})`, '', '',
      euros(r.totalEstimationAttribuesHT), euros(r.totalRetenuHT),
      r.ecartEstimationEuros == null ? '—' : `${euros(r.ecartEstimationEuros)}\n${pourcent(r.ecartEstimationPct)}`, '', '',
    ]],
    showFoot: 'lastPage',
    columnStyles: { 3: { halign: 'right' }, 4: { halign: 'right' }, 5: { halign: 'right' }, 6: { halign: 'right' }, 7: { halign: 'right' } },
  });

  let yy = ((doc as any).lastAutoTable?.finalY ?? y) + 6;
  doc.setFontSize(9);
  doc.setTextColor(...TABLEAU_GRIS.texte);
  doc.text(`Total retenu HT : ${euros(r.totalRetenuHT)}   |   TVA ${r.tvaPct} % : ${euros(r.tva)}   |   Total retenu TTC : ${euros(r.totalRetenuTTC)}`, margin, yy);
  yy += 5;
  if (r.lotsInfructueux.length) {
    const texte = `Lots sans attribution : ${r.lotsInfructueux.map(l => `${l.lot} (${LIBELLES_STATUT_LOT[l.statut].toLowerCase()})`).join(' ; ')}.`;
    const lignes = doc.splitTextToSize(texte, doc.internal.pageSize.getWidth() - 2 * margin) as string[];
    doc.text(lignes, margin, yy);
  }

  // Classement détaillé : une offre irrégulière reste visible avec son motif, sans rang.
  doc.addPage();
  const y2 = drawAgencyHeader(doc, settings, { ...lettre, title: 'Classement des offres par lot' });
  autoTable(doc, {
    ...tableauGris(margin), startY: y2,
    head: [['Lot', 'Rang', 'Entreprise', 'Montant HT', 'Statut', 'Motif']],
    body: r.lignes.flatMap(l => (l.classement.length
      ? l.classement.map(c => [l.lot, c.rang == null ? '—' : String(c.rang), c.nom, euros(c.montantHT), LIBELLES_STATUT_OFFRE[c.statut], c.motif ?? ''])
      : [[l.lot, '—', 'Aucune offre', '—', '—', '']])),
    columnStyles: { 1: { halign: 'center' }, 3: { halign: 'right' } },
  });

  drawAgencyFooters(doc, settings, lettre);
  doc.save(`Recapitulatif_RAO_${nomFichier(projectName)}.pdf`);
}

export async function genererRecapitulatifExcel(r: Recapitulatif, projectName: string, settings: AgencySettings = {}): Promise<void> {
  const [wb, logo] = await Promise.all([nouveauClasseur(), chargerLogo(settings)]);
  const euro = (header: string, width = 18): Colonne => ({ header, width, align: 'right', numFmt: FORMAT_EURO });
  const n = (v: number | null | undefined): Cellule => (v == null ? '' : v);

  const f = ajouterFeuille(wb, {
    nom: 'Récapitulatif', settings, logo, title: 'Récapitulatif du rapport d\'analyse des offres', subtitle: projectName, paysage: true,
    colonnes: [
      { header: 'Lot', width: 40 }, { header: 'Statut', width: 22 }, { header: 'Entreprise retenue', width: 30 },
      euro('Estimation HT'), euro('Montant retenu HT'), euro('Écart'), { header: 'Écart %', width: 10, align: 'right', numFmt: '0.0"%"' },
      { header: 'Offres', width: 8, align: 'right' }, { header: 'Irrégulières', width: 12, align: 'right' },
    ],
  });
  const premiere = f.entete + 1;
  r.lignes.forEach(l => f.ligne([
    l.lot, LIBELLES_STATUT_LOT[l.statut], l.retenue?.nom ?? '', n(l.estimationHT), n(l.retenue?.montantHT), n(l.ecartEstimationEuros),
    n(l.ecartEstimationPct), l.nbOffres, l.nbIrregulieres,
  ]));
  const derniere = f.entete + r.lignes.length;
  const somme = (col: string): Cellule => (r.lignes.length ? { f: `SUM(${col}${premiere}:${col}${derniere})` } : 0);
  f.total([`Total retenu (${r.lotsAttribues} sur ${r.totalLots} lots)`, '', '', n(r.totalEstimationAttribuesHT), somme('E'), n(r.ecartEstimationEuros), n(r.ecartEstimationPct), '', '']);
  f.vide();
  f.ligne([`TVA ${r.tvaPct} %`, '', '', '', n(r.tva)]);
  f.ligne(['Total retenu TTC', '', '', '', n(r.totalRetenuTTC)], { gras: true });

  const c = ajouterFeuille(wb, {
    nom: 'Classement', settings, logo, title: 'Classement des offres par lot', subtitle: projectName, paysage: true,
    colonnes: [
      { header: 'Lot', width: 40 }, { header: 'Rang', width: 8, align: 'center' }, { header: 'Entreprise', width: 32 },
      euro('Montant HT'), { header: 'Statut', width: 16 }, { header: 'Motif', width: 70 },
    ],
  });
  r.lignes.forEach(l => {
    if (!l.classement.length) { c.ligne([l.lot, '', 'Aucune offre', '', '', '']); return; }
    l.classement.forEach(o => c.ligne([l.lot, o.rang ?? '', o.nom, o.montantHT, LIBELLES_STATUT_OFFRE[o.statut], o.motif ?? '']));
  });

  await enregistrerClasseur(wb, `Recapitulatif_RAO_${nomFichier(projectName)}.xlsx`);
}
