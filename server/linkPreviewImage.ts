// Image d'illustration d'une page web (og:image, à défaut twitter:image), pour qu'un lien partagé entre dans les
// inspirations avec son visuel. Le téléchargement passe par fetchBinaryUrlSafely : hôte public seulement,
// redirections revalidées, taille plafonnée. Un échec n'en est pas un pour l'appelant : le lien se garde sans image.

const PAGE_MAX_BYTES = 3 * 1024 * 1024;
const IMAGE_MAX_BYTES = 10 * 1024 * 1024;
const TIMEOUT_MS = 10_000;
const TITLE_MAX = 240;
// Pas de SVG : il peut porter du script et serait servi depuis le stockage du cabinet.
const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif',
};

export interface LinkPreview {
  title: string | null;
  image: { buffer: Buffer; contentType: string; fileName: string } | null;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
    if (code[0] !== '#') return ENTITIES[code.toLowerCase()] ?? whole;
    const point = /^#x/i.test(code) ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
    return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : whole;
  });
}

/** Contenu des balises <meta>, par nom (property ou name) ; la première valeur non vide l'emporte. */
function metaValues(html: string): Map<string, string> {
  const values = new Map<string, string>();
  for (const [tag] of html.matchAll(/<meta\b[^>]*>/gi)) {
    const attribute = (name: string) => {
      const match = tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'));
      return match ? decodeEntities(match[1] ?? match[2] ?? match[3] ?? '').trim() : '';
    };
    const key = (attribute('property') || attribute('name')).toLowerCase();
    const content = attribute('content');
    if (key && content && !values.has(key)) values.set(key, content);
  }
  return values;
}

/** Titre et adresse absolue de l'image annoncés par une page. */
export function readPreviewMeta(html: string, pageUrl: string): { title: string | null; imageUrl: string | null } {
  const meta = metaValues(html);
  const title = meta.get('og:title') || decodeEntities(html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1] ?? '').trim();
  const image = meta.get('og:image:secure_url') || meta.get('og:image') || meta.get('twitter:image');
  let imageUrl: string | null = null;
  try {
    const absolute = image ? new URL(image, pageUrl) : null;
    if (absolute && /^https?:$/.test(absolute.protocol)) imageUrl = absolute.toString();
  } catch { /* adresse d'image illisible : la page est gardée sans visuel */ }
  return { title: title ? title.slice(0, TITLE_MAX) : null, imageUrl };
}

export async function fetchLinkPreview(url: string): Promise<LinkPreview> {
  const { fetchBinaryUrlSafely } = await import('@zinkh/archioffice-agents/server');
  const asImage = (file: { buffer: Buffer; contentType: string }): LinkPreview['image'] => {
    const contentType = file.contentType.toLowerCase();
    const extension = EXTENSIONS[contentType];
    return extension && file.buffer.length > 0 ? { buffer: file.buffer, contentType, fileName: `apercu.${extension}` } : null;
  };
  try {
    const page = await fetchBinaryUrlSafely(url, IMAGE_MAX_BYTES, TIMEOUT_MS);
    // Le lien partagé peut désigner directement une image.
    if (page.contentType.startsWith('image/')) return { title: null, image: asImage(page) };
    if (!page.contentType.includes('html')) return { title: null, image: null };
    const { title, imageUrl } = readPreviewMeta(page.buffer.subarray(0, PAGE_MAX_BYTES).toString('utf8'), page.url);
    if (!imageUrl) return { title, image: null };
    const image = await fetchBinaryUrlSafely(imageUrl, IMAGE_MAX_BYTES, TIMEOUT_MS).then(asImage).catch(() => null);
    return { title, image };
  } catch (e: any) {
    console.warn('[linkPreviewImage] aperçu indisponible :', e?.message);
    return { title: null, image: null };
  }
}
