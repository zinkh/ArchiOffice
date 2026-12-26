// Pages scannées d'un PDF mixte : un document qui a du texte ne passe pas par
// l'OCR (voir isOcrCandidate), ses pages en image resteraient donc ignorées
// sans que personne le sache.
//
// La présence d'une image se lit dans la structure du PDF, sans la décoder :
// PDF.js (getOperatorList) la décoderait, avec un décodeur JPEG réservé au
// navigateur qui lève une erreur non interceptée sous Node.
import pdfParse from 'pdf-parse';
import { PDFDocument, PDFDict, PDFName, PDFArray, PDFRawStream, decodePDFRawStream } from 'pdf-lib';

/** Début de l'avertissement posé en tête du texte (repéré par l'index). */
export const SCANNED_PAGES_MARKER = '[Pages scannées non lues :';

/** En dessous, une page ne porte qu'un numéro ou un tampon. */
const MIN_PAGE_CHARS = 30;
const MAX_RANGES = 15;
const MAX_FORM_DEPTH = 3;

async function textlessPages(buffer: Buffer): Promise<number[]> {
  const pages: number[] = [];
  // Copie : PDF.js attend que slice() copie, Buffer.slice() partage la mémoire.
  await pdfParse(new Uint8Array(buffer) as Buffer, {
    pagerender: async (page: any) => {
      const { items } = await page.getTextContent();
      if (items.map((i: any) => i.str).join('').trim().length < MIN_PAGE_CHARS) pages.push(page.pageNumber);
      return '';
    },
  });
  return pages;
}

function contentOf(stream: unknown): string {
  return stream instanceof PDFRawStream ? Buffer.from(decodePDFRawStream(stream).decode()).toString('latin1') : '';
}

/** Vrai si ce contenu dessine une image (en ligne, ou par un objet qu'il appelle). */
function drawsImage(content: string, resources: PDFDict | undefined, depth = 0): boolean {
  if (/(^|\s)BI(\s|$)/.test(content)) return true;
  const xObjects = resources?.lookupMaybe(PDFName.of('XObject'), PDFDict);
  if (!xObjects) return false;
  for (const [, name] of content.matchAll(/\/([^\s/<>[\]()]+)\s+Do(?![A-Za-z])/g)) {
    const object = xObjects.lookup(PDFName.of(name));
    if (!(object instanceof PDFRawStream)) continue;
    const subtype = object.dict.lookup(PDFName.of('Subtype'));
    if (subtype === PDFName.of('Image')) return true;
    if (subtype === PDFName.of('Form') && depth < MAX_FORM_DEPTH) {
      const own = object.dict.lookupMaybe(PDFName.of('Resources'), PDFDict);
      if (drawsImage(contentOf(object), own ?? resources, depth + 1)) return true;
    }
  }
  return false;
}

/** Numéros des pages qui montrent une image et presque aucun texte. */
export async function findScannedPages(buffer: Buffer): Promise<number[]> {
  try {
    const candidates = await textlessPages(buffer);
    if (!candidates.length) return [];
    const pdf = await PDFDocument.load(buffer, { ignoreEncryption: true, updateMetadata: false });
    return candidates.filter((number) => {
      try {
        const node = pdf.getPage(number - 1).node;
        const contents = node.Contents();
        const streams = contents instanceof PDFArray
          ? contents.asArray().map((ref) => pdf.context.lookup(ref))
          : [contents];
        return drawsImage(streams.map(contentOf).join('\n'), node.Resources());
      } catch {
        return false;
      }
    }).sort((a, b) => a - b);
  } catch {
    // PDF illisible : l'extraction du texte le signale déjà.
    return [];
  }
}

/** « 2-4, 9 » */
export function pageRanges(pages: number[]): string {
  const ranges: Array<[number, number]> = [];
  for (const page of pages) {
    const last = ranges[ranges.length - 1];
    if (last && page === last[1] + 1) last[1] = page;
    else ranges.push([page, page]);
  }
  const shown = ranges.slice(0, MAX_RANGES).map(([a, b]) => (a === b ? String(a) : `${a}-${b}`)).join(', ');
  return ranges.length > MAX_RANGES ? `${shown} et d’autres` : shown;
}

/** Avertissement à placer avant le texte, vide s'il n'y a rien à signaler. */
export function scannedPagesNote(pages: number[]): string {
  if (!pages.length) return '';
  return `${SCANNED_PAGES_MARKER} ${pageRanges(pages)}. Leur contenu n'a pas été analysé : le signaler à l'utilisateur.]\n\n`;
}
