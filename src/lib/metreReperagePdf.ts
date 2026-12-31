// Repérages PDF des métrés : une planche par page de plan (plan annoté et légende), puis le récapitulatif.
// Charte du cabinet (pdfLetterhead). Les images du plan et les pastilles sont fournies par l'appelant.
import type { AgencySettings } from './proposalExport';
import { drawAgencyFooters, drawAgencyHeader, loadLogoDataUrl, tableauGris } from './pdfLetterhead';
import { enregistrerPdf, nomSur, type Sortie } from './exportSortie';
import type { EntreeLegende, Planche, Reperage, StylePoste } from './metreReperage';
import type { TypePoste } from './metreGeometrie';

export interface ImagePlan { dataUrl: string; format: 'JPEG' | 'PNG' }

export interface OptionsReperage {
  format: 'a3' | 'a4';
  projectName?: string;
  /** Image de la page avec ses tracés, pour une largeur imprimée donnée (mm). */
  imagePlan: (planche: Planche, largeurMm: number) => Promise<ImagePlan>;
  pastille: (type: TypePoste, style: StylePoste) => string;
  sortie?: Sortie;
}

const MARGE = 14;
const LEGENDE = { a3: 95, a4: 72 };
const PASTILLE = { l: 8, h: 4 };
/** Bas de page réservé au pied et à la pagination (mm). */
const PIED = 16;

// Les polices de jsPDF n'ont pas l'espace fine insécable que rend toLocaleString en français.
const nombre = (n: number) => n.toLocaleString('fr-FR', { maximumFractionDigits: 2 }).replace(/\u202f/g, '\u00a0');
const quantite = (n: number | null, unite: string) => (n === null ? 'non calée' : `${nombre(n)}\u00a0${unite}`);

export async function exporterReperages(reperage: Reperage, settings: AgencySettings, options: OptionsReperage): Promise<void> {
  const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: options.format });
  const logo = await loadLogoDataUrl(settings.logoUrl);
  const entete = { title: 'Repérage des métrés', subtitle: options.projectName, margin: MARGE, logo };
  const base = tableauGris(MARGE);

  const titre = (texte: string, sous: string, y: number) => {
    doc.setFont('helvetica', 'bold'); doc.setFontSize(12); doc.setTextColor(17, 24, 39);
    doc.text(texte, MARGE, y + 2);
    if (sous) {
      doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(75, 85, 99);
      doc.text(sous, MARGE, y + 6.5);
    }
    return y + (sous ? 9.5 : 6);
  };

  /** Tableau des postes, pastille en première colonne ; les lots sont des lignes d'intertitre. */
  const tableau = (entrees: EntreeLegende[], colonnes: string[], cellules: (e: EntreeLegende) => string[], opts: Record<string, unknown>) => {
    const body: unknown[] = [];
    const lignes = new Map<number, EntreeLegende>();
    let lot: string | null = null;
    const avecLots = entrees.some(e => e.lot);
    for (const e of entrees) {
      if (avecLots && e.lot !== lot) {
        lot = e.lot;
        body.push([{ content: lot || 'Sans lot', colSpan: colonnes.length + 1, styles: { fontStyle: 'bold' } }]);
      }
      lignes.set(body.length, e);
      body.push(['', ...cellules(e)]);
    }
    autoTable(doc, {
      ...base,
      ...opts,
      head: [['', ...colonnes]],
      body: body as never,
      styles: { ...base.styles, valign: 'middle', overflow: 'linebreak' },
      didDrawCell: data => {
        const e = data.section === 'body' && data.column.index === 0 ? lignes.get(data.row.index) : undefined;
        if (e) doc.addImage(options.pastille(e.poste.type, e.style), 'PNG', data.cell.x + 1.5, data.cell.y + (data.cell.height - PASTILLE.h) / 2, PASTILLE.l, PASTILLE.h);
      },
    });
  };

  for (const [i, planche] of reperage.planches.entries()) {
    if (i) doc.addPage();
    const pageW = doc.internal.pageSize.getWidth();
    const pageH = doc.internal.pageSize.getHeight();
    const haut = drawAgencyHeader(doc, settings, entete) + 2;
    const colonne = LEGENDE[options.format];
    const yPlan = haut + 10;
    const rapport = planche.page.largeur / planche.page.hauteur;
    const largeur = Math.min(pageW - MARGE * 2 - colonne - 6, (pageH - PIED - yPlan) * rapport);
    const hauteur = largeur / rapport;
    // Millimètres imprimés par unité de page : avec le calage, ils donnent l'échelle du tirage.
    const echelle = planche.page.metres_par_unite
      ? `Échelle du tirage : environ 1/${Math.round((planche.page.metres_par_unite * 1000) / (largeur / planche.page.largeur))}`
      : 'Page non calée : surfaces et longueurs non calculées';
    titre(planche.page.nom, echelle, haut);
    const image = await options.imagePlan(planche, largeur);
    doc.addImage(image.dataUrl, image.format, MARGE, yPlan, largeur, hauteur, undefined, 'FAST');
    doc.setDrawColor(156, 163, 175); doc.setLineWidth(0.25);
    doc.rect(MARGE, yPlan, largeur, hauteur);
    if (planche.legende.length) tableau(planche.legende, ['Poste', 'Sur ce plan'], e => [`${e.poste.repere} ${e.poste.nom}`, quantite(e.quantite, e.poste.unite)], {
      startY: yPlan,
      margin: { ...base.margin, left: pageW - MARGE - colonne },
      columnStyles: { 0: { cellWidth: PASTILLE.l + 3 }, 2: { cellWidth: 24, halign: 'right' } },
    });
    if (planche.traces.some(t => t.deduction)) {
      doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(75, 85, 99);
      const fin = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;
      doc.text('Contour en tirets : surface ou longueur déduite.', pageW - MARGE - colonne, fin + 4);
    }
  }

  // Des plans seulement annotés n'ont rien à totaliser.
  if (reperage.recapitulatif.length) {
    if (reperage.planches.length) doc.addPage();
    let y = titre('Récapitulatif des métrés', '', drawAgencyHeader(doc, settings, entete) + 2);
    const avertissements = [
      reperage.nonCalees.length ? `Totaux incomplets, pages non calées : ${reperage.nonCalees.join(', ')}.` : '',
      reperage.sansFichier.length ? `Plans dont le fichier est inaccessible, sans planche : ${reperage.sansFichier.join(', ')}.` : '',
    ].filter(Boolean);
    if (avertissements.length) {
      doc.setFont('helvetica', 'italic'); doc.setFontSize(8.5); doc.setTextColor(75, 85, 99);
      const lignes = doc.splitTextToSize(avertissements.join(' '), doc.internal.pageSize.getWidth() - MARGE * 2) as string[];
      doc.text(lignes, MARGE, y + 1);
      y += lignes.length * 4 + 1;
    }
    tableau(reperage.recapitulatif, ['Poste', 'Détail par plan', 'Total'], e => [
      `${e.poste.repere} ${e.poste.nom}`,
      e.parPage.map(l => `${l.page} : ${quantite(l.quantite, e.poste.unite)}`).join('\n'),
      quantite(e.quantite, e.poste.unite),
    ], { startY: y + 1, columnStyles: { 0: { cellWidth: PASTILLE.l + 3 }, 3: { cellWidth: 32, halign: 'right', fontStyle: 'bold' } } });

  }
  drawAgencyFooters(doc, settings, entete);
  await enregistrerPdf(doc, nomSur(`Reperages_${options.projectName || 'metres'}.pdf`), options.sortie);
}
