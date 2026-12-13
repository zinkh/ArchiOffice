// Rendu PDF du rapport d'analyse des offres détaillé : parcourt les blocs de `actRaoDetail.ts` (les mêmes que le Word).
// Charte du cabinet : logo et coordonnées sur la première page, ligne réduite ensuite, tableaux en nuances de gris,
// pied de page avec l'adresse et pagination « P1|2 ».
import type { AgencySettings } from './proposalExport';
import { drawAgencyFooters, drawAgencyHeader, loadLogoDataUrl, tableauGris, TABLEAU_GRIS } from './pdfLetterhead';
import { orientationJsPdf, type MiseEnPageAct } from './actMiseEnPage';
import type { RaoDetaille } from './actRaoDetail';

const MARGE = 14;
const HAUT_LIGNE = 4.3;

export async function dessinerRaoDetaillePdf(
  rao: RaoDetaille, projectName: string, settings: AgencySettings, mep: MiseEnPageAct,
) {
  const [{ default: jsPDF }, { default: autoTable }, logo] = await Promise.all([
    import('jspdf'), import('jspdf-autotable'), loadLogoDataUrl(settings.logoUrl),
  ]);
  const doc = new jsPDF({ orientation: orientationJsPdf(mep), unit: 'mm', format: 'a4' });
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const largeur = W - 2 * MARGE;
  const lettre = { title: rao.titre, subtitle: projectName, margin: MARGE, logo };
  const BAS = H - 18;

  let y = drawAgencyHeader(doc, settings, lettre);
  /** Page sans contenu encore : un saut de page demandé n'en ouvre pas une deuxième. */
  let pageNeuve = true;

  const nouvellePage = () => {
    doc.addPage();
    y = drawAgencyHeader(doc, settings, lettre);
    pageNeuve = true;
  };
  const assurer = (hauteur: number) => { if (y + hauteur > BAS) nouvellePage(); };
  const police = (gras: boolean, taille: number) => {
    doc.setFont('helvetica', gras ? 'bold' : 'normal');
    doc.setFontSize(taille);
    doc.setTextColor(...TABLEAU_GRIS.texte);
  };
  const ecrireLignes = (lignes: string[], x: number) => {
    for (const l of lignes) {
      assurer(HAUT_LIGNE);
      doc.text(l, x, y);
      y += HAUT_LIGNE;
      pageNeuve = false;
    }
  };

  for (const b of rao.blocs) {
    switch (b.t) {
      case 'chapitre': {
        assurer(16);
        y += pageNeuve ? 0 : 4;
        police(true, 13);
        doc.text(b.texte, MARGE, y + 1);
        doc.setDrawColor(...TABLEAU_GRIS.entete);
        doc.setLineWidth(0.4);
        doc.line(MARGE, y + 3, W - MARGE, y + 3);
        y += 9;
        pageNeuve = false;
        break;
      }
      case 'titre2':
        assurer(14);
        y += 2;
        police(true, 11);
        doc.text(b.texte, MARGE, y);
        y += 6.5;
        pageNeuve = false;
        break;
      case 'titre3':
        assurer(11);
        y += 1.5;
        police(true, 9.5);
        doc.text(b.texte, MARGE, y);
        y += 5.5;
        pageNeuve = false;
        break;
      case 'texte': {
        police(!!b.gras, 9);
        ecrireLignes(doc.splitTextToSize(b.texte, largeur) as string[], MARGE);
        y += 1.5;
        break;
      }
      case 'puces': {
        police(false, 9);
        for (const item of b.items) {
          const lignes = doc.splitTextToSize(item, largeur - 6) as string[];
          assurer(HAUT_LIGNE);
          doc.text('•', MARGE + 1.5, y);
          ecrireLignes(lignes, MARGE + 6);
        }
        y += 1.5;
        break;
      }
      case 'tableau': {
        assurer(20);
        const accent = new Set(b.accent ?? []);
        const droite = Object.fromEntries((b.droite ?? []).map(c => [c, { halign: 'right' as const }]));
        autoTable(doc, {
          ...tableauGris(MARGE),
          startY: y,
          head: [b.entete],
          body: b.lignes,
          foot: b.pied ? [b.pied] : undefined,
          showFoot: 'lastPage',
          styles: { fontSize: 8, textColor: TABLEAU_GRIS.texte, cellPadding: 1.8 },
          columnStyles: droite,
          didParseCell: (d: any) => {
            if (d.section === 'body' && accent.has(d.row.index)) {
              d.cell.styles.fontStyle = 'bold';
              d.cell.styles.fillColor = TABLEAU_GRIS.groupe;
            }
            // Les entêtes des colonnes de chiffres s'alignent comme leurs valeurs.
            if ((d.section === 'head' || d.section === 'foot') && (b.droite ?? []).includes(d.column.index)) d.cell.styles.halign = 'right';
          },
        });
        y = ((doc as any).lastAutoTable?.finalY ?? y) + 5;
        pageNeuve = false;
        break;
      }
      case 'saisie': {
        const hauteur = 6 + b.lignes * 7;
        assurer(hauteur);
        police(false, 8.5);
        doc.text(`${b.libelle} :`, MARGE, y);
        doc.setDrawColor(...TABLEAU_GRIS.groupe);
        doc.setLineWidth(0.25);
        for (let i = 1; i <= b.lignes; i++) doc.line(MARGE, y + i * 7, W - MARGE, y + i * 7);
        y += hauteur;
        pageNeuve = false;
        break;
      }
      case 'saut':
        if (!pageNeuve && (b.force || mep.sautsDePage)) nouvellePage();
        break;
    }
  }

  drawAgencyFooters(doc, settings, lettre);
  return doc;
}
