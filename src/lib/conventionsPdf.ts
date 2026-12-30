// Dessin d'une convention annexée au contrat de maîtrise d'œuvre (textes : conventionsMoe.ts).
// Noir, blanc et gris ; l'en-tête réduit, le pied et la pagination sont posés par
// `drawAgencyFooters` une fois tout le document terminé.
import type { jsPDF } from 'jspdf';
import { A_COMPLETER, type ArticleConvention, type Convention, type PartieConvention } from './conventionsMoe';
import { TABLEAU_GRIS } from './pdfLetterhead';

export type AutoTable = (doc: jsPDF, options: Record<string, unknown>) => void;

export const MARGE = 20;
export const HAUT = 24;
export const BAS_UTILE = 278;
export const INTERLIGNE = 4.3;
const HAUTEUR_SIGNATURE = 32;
export const GRIS_DOUX: [number, number, number] = [107, 114, 128];

/** Curseur vertical : passe à la page suivante quand la hauteur demandée ne tient plus. */
export class Curseur {
  y = HAUT;
  constructor(readonly doc: jsPDF, readonly largeur: number) {}

  reserver(hauteur: number): void {
    if (this.y + hauteur <= BAS_UTILE) return;
    this.doc.addPage();
    this.y = HAUT;
  }

  texte(contenu: string, x = MARGE, largeur = this.largeur): void {
    for (const ligne of this.doc.splitTextToSize(contenu, largeur) as string[]) {
      this.reserver(INTERLIGNE);
      this.doc.text(ligne, x, this.y);
      this.y += INTERLIGNE;
    }
  }

  style(gras: boolean, taille: number, couleur: [number, number, number] = TABLEAU_GRIS.texte): void {
    this.doc.setFont('helvetica', gras ? 'bold' : 'normal');
    this.doc.setFontSize(taille);
    this.doc.setTextColor(...couleur);
  }
}

function dessinerPartie(c: Curseur, partie: PartieConvention, numero: number): void {
  c.reserver(INTERLIGNE * 4);
  c.style(true, 9);
  c.texte(`${numero}. ${partie.nom}`);
  c.style(false, 8.5);
  c.texte(partie.qualite, MARGE + 4, c.largeur - 4);
  c.texte(`Représenté par : ${partie.representant || A_COMPLETER}`, MARGE + 4, c.largeur - 4);
  c.texte(`Adresse : ${partie.adresse || A_COMPLETER}. SIRET : ${partie.siret || A_COMPLETER}.`, MARGE + 4, c.largeur - 4);
  c.y += 1.5;
}

function dessinerTableau(c: Curseur, tableau: NonNullable<ArticleConvention['tableau']>, autoTable: AutoTable): void {
  autoTable(c.doc, {
    startY: c.y,
    margin: { left: MARGE, right: MARGE, top: HAUT, bottom: 297 - BAS_UTILE },
    head: [tableau.entete],
    body: tableau.lignes,
    foot: tableau.total ? [tableau.total] : undefined,
    showFoot: 'lastPage',
    rowPageBreak: 'avoid',
    styles: { fontSize: tableau.entete.length > 5 ? 6.5 : 8, cellPadding: 1.8, textColor: TABLEAU_GRIS.texte },
    headStyles: { fillColor: TABLEAU_GRIS.entete, textColor: 255 },
    footStyles: { fillColor: TABLEAU_GRIS.groupe, textColor: TABLEAU_GRIS.texte, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: TABLEAU_GRIS.alterne },
  });
  c.y = (c.doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 5;
}

function dessinerArticle(c: Curseur, article: ArticleConvention, numero: number, autoTable: AutoTable): void {
  // Le titre ne reste jamais seul en bas de page.
  c.reserver(INTERLIGNE * 4);
  c.y += 2;
  c.style(true, 9.5);
  c.texte(`Article ${numero}. ${article.titre}`);
  c.y += 0.5;
  c.style(false, 8.5);
  for (const paragraphe of article.paragraphes) {
    c.texte(paragraphe);
    c.y += 1;
  }
  if (article.tableau) dessinerTableau(c, article.tableau, autoTable);
}

export function dessinerSignatures(c: Curseur, parties: Pick<PartieConvention, 'nom' | 'qualite'>[]): void {
  const largeurCase = (c.largeur - 5) / 2;
  const rangees = Math.ceil(parties.length / 2);
  c.reserver(12 + HAUTEUR_SIGNATURE);
  c.y += 4;
  c.style(false, 8.5);
  c.texte(`Fait à ..............................., le ..............................., en ${parties.length} exemplaires originaux.`);
  for (let r = 0; r < rangees; r++) {
    c.reserver(HAUTEUR_SIGNATURE + 3);
    parties.slice(r * 2, r * 2 + 2).forEach((partie, i) => {
      const x = MARGE + i * (largeurCase + 5);
      c.doc.setDrawColor(200, 200, 200);
      c.doc.rect(x, c.y, largeurCase, HAUTEUR_SIGNATURE);
      c.style(true, 8.5);
      c.doc.text((c.doc.splitTextToSize(partie.nom, largeurCase - 6) as string[])[0], x + 3, c.y + 5);
      c.style(false, 7.5, GRIS_DOUX);
      c.doc.text((c.doc.splitTextToSize(partie.qualite, largeurCase - 6) as string[])[0], x + 3, c.y + 9);
      c.doc.text('Nom, signature et cachet', x + 3, c.y + 13);
    });
    c.y += HAUTEUR_SIGNATURE + 3;
  }
}

/** Ajoute la convention au document, à partir d'une nouvelle page. */
export function dessinerConvention(doc: jsPDF, convention: Convention, numeroAnnexe: number, autoTable: AutoTable): void {
  doc.addPage();
  const c = new Curseur(doc, doc.internal.pageSize.getWidth() - 2 * MARGE);
  c.style(false, 8.5, GRIS_DOUX);
  c.texte(`Annexe ${numeroAnnexe} au contrat de maîtrise d'œuvre`);
  c.y += 2;
  c.style(true, 14);
  c.texte(convention.titre);
  c.y += 2;
  c.style(false, 9);
  c.texte(`Opération : ${convention.objet}`);
  c.y += 3;
  c.style(true, 9.5);
  c.texte('Entre les soussignés');
  c.y += 1;
  convention.parties.forEach((p, i) => dessinerPartie(c, p, i + 1));
  convention.articles.forEach((a, i) => dessinerArticle(c, a, i + 1, autoTable));
  dessinerSignatures(c, convention.parties);
}
