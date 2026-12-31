// pdf.js pour les métrés : worker auto-hébergé (hors ligne compris) et lecture des pages d'un PDF.
import { pdfjs } from 'react-pdf';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { resolveSignedUrl } from '../../lib/signedStorageUrl';

// react-pdf pose un chemin relatif qui n'existe pas dès son import : affectation inconditionnelle.
pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export async function nombreDePages(fileUrl: string): Promise<number> {
  const chargement = pdfjs.getDocument({ url: await resolveSignedUrl(fileUrl) });
  try {
    return (await chargement.promise).numPages;
  } finally {
    void chargement.destroy();
  }
}

/** Pixels par millimètre imprimé (environ 200 points par pouce) et surface maximale d'un canvas (iOS). */
const PIXELS_PAR_MM = 8;
const PIXELS_MAX = 14_000_000;

/**
 * Image d'une page du PDF pour l'impression, sur laquelle `dessiner` ajoute les tracés.
 * `echelle` : pixels par unité de page ; `mm` : pixels par millimètre imprimé.
 */
export async function imagePage(
  fileUrl: string, numero: number, largeurMm: number,
  dessiner: (ctx: CanvasRenderingContext2D, echelle: number, mm: number) => void,
): Promise<string> {
  const chargement = pdfjs.getDocument({ url: await resolveSignedUrl(fileUrl) });
  try {
    const page = await (await chargement.promise).getPage(numero);
    const base = page.getViewport({ scale: 1 });
    const echelle = Math.min((largeurMm * PIXELS_PAR_MM) / base.width, Math.sqrt(PIXELS_MAX / (base.width * base.height)));
    const vue = page.getViewport({ scale: echelle });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(vue.width);
    canvas.height = Math.round(vue.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('canvas');
    await page.render({ canvas, canvasContext: ctx, viewport: vue }).promise;
    dessiner(ctx, echelle, canvas.width / largeurMm);
    return canvas.toDataURL('image/jpeg', 0.88);
  } finally {
    void chargement.destroy();
  }
}

/** Dimensions d'une page en unités PDF (échelle 1, rotation de la page appliquée). */
export async function dimensionsPage(fileUrl: string, numero: number): Promise<{ largeur: number; hauteur: number }> {
  const chargement = pdfjs.getDocument({ url: await resolveSignedUrl(fileUrl) });
  try {
    const page = await (await chargement.promise).getPage(numero);
    const vue = page.getViewport({ scale: 1 });
    return { largeur: vue.width, hauteur: vue.height };
  } finally {
    void chargement.destroy();
  }
}
