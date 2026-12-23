// Pose du QR code sur un plan PDF (toutes les pages) et étiquette à coller. Le fichier d'origine n'est jamais modifié.
import { PDFDocument, StandardFonts, degrees, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import QRCode from 'qrcode';

export const COINS = ['haut-gauche', 'haut-droite', 'bas-gauche', 'bas-droite'] as const;
export type Coin = typeof COINS[number];
/** Côté du QR code en millimètres. */
export const TAILLES_MM = [20, 25, 35] as const;

export interface Timbre { url: string; index: string; date: string | null }

const MM = 72 / 25.4;
const MARGE_MM = 8;
const ZONE_SILENCE = 4;
const LARGEUR_TEXTE = 1.35; // en côtés de QR code
const NOIR = rgb(0, 0, 0);

const winAnsi = (s: string) => s.replace(/[^\x20-\x7e\xa0-\xff]/g, '?');

function texteAjuste(font: PDFFont, texte: string, taille: number, largeur: number): number {
  return Math.min(taille, (taille * largeur) / Math.max(font.widthOfTextAtSize(texte, taille), 1));
}

/** Le timbre seul : QR code, indice, date, consigne, sur fond blanc bordé de noir. */
export async function timbrePdf(t: Timbre, tailleMm: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const [gras, normal] = [await doc.embedFont(StandardFonts.HelveticaBold), await doc.embedFont(StandardFonts.Helvetica)];
  const c = tailleMm * MM;
  const page = doc.addPage([c * (1 + LARGEUR_TEXTE), c]);
  page.drawRectangle({ x: 0.4, y: 0.4, width: page.getWidth() - 0.8, height: c - 0.8, color: rgb(1, 1, 1), borderColor: NOIR, borderWidth: 0.6 });

  const { modules } = QRCode.create(t.url, { errorCorrectionLevel: 'M' });
  const n = modules.size;
  let path = '';
  for (let r = 0; r < n; r++) for (let k = 0; k < n; k++) if (modules.get(r, k)) path += `M${k + ZONE_SILENCE} ${r + ZONE_SILENCE}h1v1h-1z`;
  page.drawSvgPath(path, { x: 0, y: c, scale: c / (n + ZONE_SILENCE * 2), color: NOIR, borderWidth: 0 });

  const largeur = c * (LARGEUR_TEXTE - 0.1);
  const ligne = (texte: string, font: PDFFont, y: number, taille: number) => {
    const s = winAnsi(texte);
    page.drawText(s, { x: c, y: c * y, size: texteAjuste(font, s, c * taille, largeur), font, color: NOIR });
  };
  ligne(`Indice ${t.index}`, gras, 0.68, 0.18);
  if (t.date) ligne(`Déposé le ${t.date}`, normal, 0.51, 0.1);
  ligne('Scannez avant exécution :', normal, 0.3, 0.1);
  ligne('ce plan est-il à jour ?', normal, 0.17, 0.1);
  return doc.save();
}

/** Position (repère de la page, avant rotation d'affichage) d'un point donné dans la page telle qu'on la voit. */
function versPage(page: PDFPage, dx: number, dy: number, rotation: number): { x: number; y: number } {
  const { x, y, width, height } = page.getCropBox();
  if (rotation === 90) return { x: x + width - dy, y: y + dx };
  if (rotation === 180) return { x: x + width - dx, y: y + height - dy };
  if (rotation === 270) return { x: x + dy, y: y + height - dx };
  return { x: x + dx, y: y + dy };
}

export async function timbrerPlan(source: Uint8Array, t: Timbre, coin: Coin, tailleMm: number): Promise<Uint8Array> {
  const doc = await PDFDocument.load(source);
  const [timbre] = await doc.embedPdf(await timbrePdf(t, tailleMm));
  for (const page of doc.getPages()) {
    const rotation = ((page.getRotation().angle % 360) + 360) % 360;
    const boite = page.getCropBox();
    const [largeur, hauteur] = rotation % 180 === 0 ? [boite.width, boite.height] : [boite.height, boite.width];
    // Sur une petite page (A4), le timbre et sa marge ne dépassent pas la moitié de la largeur.
    const echelle = Math.min(1, largeur / 2 / timbre.width);
    const marge = MARGE_MM * MM * echelle;
    const [w, h] = [timbre.width * echelle, timbre.height * echelle];
    const dx = coin.endsWith('gauche') ? marge : largeur - w - marge;
    const dy = coin.startsWith('bas') ? marge : hauteur - h - marge;
    page.drawPage(timbre, { ...versPage(page, dx, dy, rotation), width: w, height: h, rotate: degrees(rotation) });
  }
  return doc.save();
}
