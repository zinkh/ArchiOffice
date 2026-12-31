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
