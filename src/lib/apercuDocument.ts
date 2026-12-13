// Aperçu d'un document dans l'application (offres reçues de l'ACT, GED) : quelle lecture pour quel
// format, et la lecture elle-même (tableur, texte d'un document Word ou OpenDocument). Rien n'est
// écrit nulle part : on lit des octets déjà téléchargés par l'écran. Les PDF et les images sont
// affichés tels quels par le navigateur, sans lecture ici.

export type TypeApercu = 'pdf' | 'image' | 'tableur' | 'texte' | 'inconnu';

export interface FeuilleApercu { nom: string; lignes: string[][]; tronquee: boolean }

/** Au-delà, le fichier n'est pas chargé pour l'aperçu : « Ouvrir » reste possible. */
export const APERCU_MAX_OCTETS = 25 * 1024 * 1024;
export const APERCU_MAX_LIGNES = 300;
export const APERCU_MAX_COLONNES = 30;
export const APERCU_MAX_PARAGRAPHES = 2000;

const IMAGES = ['png', 'jpg', 'jpeg', 'gif', 'webp'];
const TABLEURS = ['xlsx', 'ods', 'csv'];
const TEXTES = ['docx', 'odt'];

export function extensionApercu(nom: string): string {
  const i = nom.lastIndexOf('.');
  return i < 0 ? '' : nom.slice(i + 1).toLowerCase();
}

/** Le format se lit sur l'extension d'abord, à défaut sur le type MIME annoncé. */
export function typeApercu(nom: string, mime?: string | null): TypeApercu {
  const ext = extensionApercu(nom);
  if (ext === 'pdf') return 'pdf';
  if (IMAGES.includes(ext)) return 'image';
  if (TABLEURS.includes(ext)) return 'tableur';
  if (TEXTES.includes(ext)) return 'texte';
  const m = (mime || '').toLowerCase();
  if (m === 'application/pdf') return 'pdf';
  if (m.startsWith('image/') && IMAGES.includes(m.slice(6))) return 'image';
  return 'inconnu';
}

/** Type MIME donné au blob affiché par le navigateur (PDF et images). */
export function mimeApercu(nom: string, mime?: string | null): string {
  const ext = extensionApercu(nom);
  if (ext === 'pdf') return 'application/pdf';
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  if (IMAGES.includes(ext)) return `image/${ext}`;
  return mime || 'application/octet-stream';
}

/** Feuilles d'un classeur (xlsx, ods, csv) : textes tels qu'affichés, bornés en lignes et en colonnes. */
export async function feuillesApercu(data: ArrayBuffer): Promise<FeuilleApercu[]> {
  const XLSX = await import('xlsx');
  const classeur = XLSX.read(data, { type: 'array', sheetRows: APERCU_MAX_LIGNES + 1 });
  return classeur.SheetNames.map(nom => {
    const brut = XLSX.utils.sheet_to_json<unknown[]>(classeur.Sheets[nom], { header: 1, raw: false, defval: '', blankrows: false });
    const tronquee = brut.length > APERCU_MAX_LIGNES || brut.some(l => l.length > APERCU_MAX_COLONNES);
    const lignes = brut.slice(0, APERCU_MAX_LIGNES).map(l => l.slice(0, APERCU_MAX_COLONNES).map(c => String(c ?? '')));
    return { nom, lignes, tronquee };
  }).filter(f => f.lignes.length > 0);
}

const decoder = (s: string) => s
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

/** Paragraphes de `word/document.xml` (Word). */
export function paragraphesDocx(xml: string): string[] {
  return xml.split('</w:p>').map(p => decoder(
    [...p.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:tab\s*\/>/g)].map(m => m[1] ?? '\t').join(''),
  ).trim()).filter(Boolean);
}

/** Paragraphes et titres de `content.xml` (OpenDocument texte). */
export function paragraphesOdt(xml: string): string[] {
  return xml.split(/<\/text:(?:p|h)>/).map(p => decoder(
    p.replace(/<text:tab\s*\/>/g, '\t').replace(/<text:s(?:\s[^>]*)?\/>/g, ' ').replace(/<text:line-break\s*\/>/g, '\n').replace(/<[^>]+>/g, ''),
  ).trim()).filter(Boolean);
}

/** Texte d'un document Word (docx) ou OpenDocument (odt), sans mise en page. */
export async function paragraphesApercu(data: ArrayBuffer, nom: string): Promise<{ paragraphes: string[]; tronque: boolean }> {
  const { default: JSZip } = await import('jszip');
  const zip = await JSZip.loadAsync(data);
  const odt = extensionApercu(nom) === 'odt';
  const entree = zip.file(odt ? 'content.xml' : 'word/document.xml');
  if (!entree) return { paragraphes: [], tronque: false };
  const xml = await entree.async('string');
  const tous = odt ? paragraphesOdt(xml) : paragraphesDocx(xml);
  return { paragraphes: tous.slice(0, APERCU_MAX_PARAGRAPHES), tronque: tous.length > APERCU_MAX_PARAGRAPHES };
}
