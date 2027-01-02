// Lecture du texte et des octets d'un document déposé. Commun au cœur d'ArchiOffice et aux agents.
// Pinned to the 1.x line deliberately: pdf-parse@2 depends on @napi-rs/canvas
// (a Rust native binary, for its screenshot/image-rendering features, which
// this file never uses) — that native module's runtime needs system
// libraries (font rendering, etc.) that a minimal server image (this repo's
// Dockerfile is node:22-slim) doesn't ship, so simply reading a PDF crashed
// the whole Node process, not something a try/catch here can guard against.
// 1.x is a pure-JS text-only extractor with zero native dependencies.
import pdfParse from 'pdf-parse';
import mammoth from 'mammoth';
import { parseWithActiveEngine } from './documentParser.js';
import { ocrDocument, isOcrCandidate } from './ocr.js';
import { readExternalFile } from './externalFiles.js';
import { findScannedPages, scannedPagesNote } from './scannedPages.js';

// Parses the bucket + object path back out of a stored getPublicUrl()-shaped
// string (…/storage/v1/object/public/<bucket>/<path>) — duplicated in miniature
// from server/storagePaths.ts's parseStorageRef() rather than imported, since
// this package is self-contained
// and shouldn't reach into the root app's server/ directory.
function parseStorageRef(fileUrl: string): { bucket: string; path: string } | null {
  const marker = '/object/public/';
  const idx = fileUrl.indexOf(marker);
  if (idx === -1) return null;
  const rest = fileUrl.slice(idx + marker.length);
  const slash = rest.indexOf('/');
  if (slash === -1) return null;
  const bucket = rest.slice(0, slash);
  const path = decodeURIComponent(rest.slice(slash + 1));
  return bucket && path ? { bucket, path } : null;
}

// Reads a document's bytes for content extraction. Our own storage buckets
// are private, so this goes through the service-role Storage client (which
// bypasses that privacy, like a table query bypasses RLS) rather than a
// plain fetch() against the stored reference URL, which would 401/403.
// Falls back to a direct fetch for anything that isn't one of our own
// storage refs (e.g. a document imported from an external link).
export async function readStorageObject(supabaseAdmin: any, tenantId: string, fileUrl: string): Promise<{ buffer: Buffer; contentType: string } | null> {
  // Un fichier hébergé sur l'espace de stockage du cabinet (Google Drive,
  // Dropbox, Nextcloud, kDrive) n'est joignable ni par Storage ni par un fetch
  // direct : seul l'hôte sait construire l'adaptateur. Sans ce passage, les
  // agents cesseraient de lire les pièces jointes récentes en rapportant
  // simplement que le document est vide.
  const external = await readExternalFile(tenantId, fileUrl || '');
  if (external) return external;

  const ref = parseStorageRef(fileUrl || '');
  if (ref) {
    const { data, error } = await supabaseAdmin.storage.from(ref.bucket).download(ref.path);
    if (error || !data) return null;
    const arrayBuffer = await data.arrayBuffer();
    return { buffer: Buffer.from(arrayBuffer), contentType: data.type || '' };
  }
  try {
    const res = await fetch(fileUrl);
    if (!res.ok) return null;
    const arrayBuffer = await res.arrayBuffer();
    return { buffer: Buffer.from(arrayBuffer), contentType: res.headers.get('content-type') ?? '' };
  } catch {
    return null;
  }
}

/** Blanc entre deux morceaux d'une même ligne, ou retour en arrière franc. Un simple crénage n'en est pas un. */
const apart = (gap: number, size: number) => gap > 0.2 * size || gap < -2 * size;

// Extraction texte-seul (pas de vision) pour un document de la bibliothèque
// de connaissances d'un agent : une réglementation ou un DTU est un texte,
// jamais une photo à lire pixel par pixel comme une pièce jointe de message
// (voir la note sur ctx.documentImages plus bas) — pas de branche vision ici,
// volontairement, pour rester le sous-ensemble strictement nécessaire plutôt
// que de dupliquer toute la marche à suivre de la boucle contentFetches
// ci-dessous (redirection PDF scanné vers rasterizePdf comprise).
export async function extractKnowledgeDocText(
  supabaseAdmin: any,
  tenantId: string,
  doc: { name: string; file_url: string },
  // Faux pour la bibliothèque d'un agent, relue à CHAQUE tour de chaque
  // conversation : Nomic se paie à la page, et le même DTU refacturé à chaque
  // message n'apporterait rien qu'une lecture locale n'ait déjà donné.
  // Vrai pour une lecture ponctuelle (analyse du DCE, génération du CCTP).
  allowNomic: boolean = true,
  // Optional physical page references, only for PDFs with a local text layer.
  pdfPages?: Map<number, string>,
): Promise<string | null> {
  const fetched = await readStorageObject(supabaseAdmin, tenantId, doc.file_url);
  if (!fetched) return null;
  const { buffer, contentType } = fetched;
  const lowerName = String(doc.name || '').toLowerCase();

  // Nomic Parse quand il est le moteur choisi dans /admin (plans et pièces du
  // DCE surtout, voir documentParser.ts) ; null = moteur local ci-dessous.
  const nomicText = allowNomic ? await parseWithActiveEngine(lowerName, buffer) : null;
  if (nomicText) return nomicText;

  let text: string | null = null;
  if (lowerName.endsWith('.pdf')) {
    // PDF.js expects Uint8Array.slice() to copy its input. Buffer.slice() shares memory.
    const input = pdfPages ? new Uint8Array(buffer) : buffer;
    text = (await pdfParse(input, pdfPages ? {
      pagerender: async (page: any) => {
        const { items } = await page.getTextContent();
        let line: number | undefined;
        let end = 0;
        let content = '';
        for (const item of items) {
          const y = item.transform[5];
          if (line !== undefined && y !== line) content += '\n';
          // Les colonnes d'un tableau sont des morceaux séparés par un blanc, sans caractère espace.
          else if (line !== undefined && apart(item.transform[4] - end, Math.abs(item.transform[3]) || 10) && !/\s$/.test(content) && !/^\s/.test(item.str)) content += ' ';
          content += item.str;
          line = y;
          end = item.transform[4] + (item.width || 0);
        }
        if (Number.isInteger(page.pageNumber) && page.pageNumber > 0) pdfPages.set(page.pageNumber, content);
        return content;
      },
    } : undefined)).text;
  } else if (lowerName.endsWith('.docx')) {
    text = (await mammoth.extractRawText({ buffer })).value;
  } else if (contentType.includes('text') || contentType.includes('json') || contentType.includes('csv') || contentType.includes('xml')) {
    text = buffer.toString('utf8');
  }

  if (isOcrCandidate(lowerName, text)) {
    const ocr = await ocrDocument(lowerName, buffer).catch(() => null);
    if (ocr?.text?.trim()) {
      pdfPages?.clear();
      text = ocr.text;
    }
  }

  if (lowerName.endsWith('.pdf') && !isOcrCandidate(lowerName, text)) {
    text = scannedPagesNote(await findScannedPages(buffer)) + text;
  }

  return text && text.trim() ? text : null;
}
