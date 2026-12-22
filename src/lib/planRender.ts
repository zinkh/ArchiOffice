// ── Rendu d'un plan en image, extraits et chargement de photos ───────────────
// Sert la fiche d'une réserve (extrait de plan autour du repère) et l'export
// PDF de la liste de réserves (plan entier avec tous les repères, extrait par
// réserve, photos). Un plan est un PDF (première page — c'est celle sur
// laquelle PlanAnnotator pose les repères) ou une image.
//
// Les coordonnées d'un repère (`x`/`y`) sont en POURCENTAGE de la page,
// comme les stocke PlanAnnotator : indépendantes de l'échelle de rendu.
import { pdfjs } from 'react-pdf';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { resolveSignedUrl } from './signedStorageUrl';
import { texteSurCouleur } from './reserveCouleurs';
import { getPreparedImage, exportImageKey, isCacheableRef, blobToDataUrl, canvasToJpegBlob, type PreparedImage, PHOTO_EXPORT_MAX_SIDE, PLAN_EXPORT_WIDTH } from './exportImageCache';

// Même worker auto-hébergé que PlanAnnotator : ce module peut être chargé
// sans lui (export lancé depuis une liste sans plan affiché, fond de croquis).
// Affectation INCONDITIONNELLE : react-pdf fixe lui-même `workerSrc = 'pdf.worker.mjs'` (un chemin relatif
// qui n'existe pas) dès qu'il est importé, donc tester « pas encore défini » ne se vérifiait jamais et le
// rendu d'un PDF ne marchait que si PlanAnnotator s'était déjà chargé.
pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const isPdfRef = (fileUrl: string) => fileUrl.includes('application/pdf') || /\.pdf(\?|$)/i.test(fileUrl);

function loadImageElement(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Image illisible'));
    img.src = url;
  });
}

// Un même plan est demandé une fois par réserve qui s'y rapporte : le rendu
// (coûteux pour un PDF A0) est mis en cache par référence de fichier.
const planCache = new Map<string, Promise<HTMLCanvasElement>>();

/**
 * Rend la première page d'un plan sur un canvas de `maxWidth` px de large au
 * plus (le rapport largeur/hauteur est conservé).
 */
export function renderPlanToCanvas(fileUrl: string, maxWidth = PLAN_EXPORT_WIDTH): Promise<HTMLCanvasElement> {
  const key = `${fileUrl}#${maxWidth}`;
  let pending = planCache.get(key);
  if (!pending) {
    pending = (async () => {
      // Rendu déjà fait lors d'une session précédente (ou par le préchargement) : relu sur l'appareil,
      // sans retélécharger ni rendre le PDF.
      if (isCacheableRef(fileUrl)) {
        const prepared = await getPreparedImage(exportImageKey('plan', fileUrl, maxWidth), async () => {
          const canvas = await renderPlanSource(fileUrl, maxWidth);
          return { blob: await canvasToJpegBlob(canvas, PLAN_JPEG_QUALITY), width: canvas.width, height: canvas.height };
        });
        if (prepared) return blobToCanvas(prepared);
      }
      return renderPlanSource(fileUrl, maxWidth);
    })();
    planCache.set(key, pending);
    pending.catch(() => planCache.delete(key));
  }
  return pending;
}

/** Qualité du rendu de plan conservé : élevée, les extraits et l'annexe en sont recompressés ensuite. */
const PLAN_JPEG_QUALITY = 0.92;

async function renderPlanSource(fileUrl: string, maxWidth: number): Promise<HTMLCanvasElement> {
  const url = await resolveSignedUrl(fileUrl);
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas indisponible');
  if (isPdfRef(fileUrl)) {
    const loading = pdfjs.getDocument({ url });
    const doc = await loading.promise;
    try {
      const page = await doc.getPage(1);
      const base = page.getViewport({ scale: 1 });
      const scale = Math.min(maxWidth / base.width, 4);
      const viewport = page.getViewport({ scale });
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport } as any).promise;
    } finally {
      // Libère le document pdf.js (un A0 pèse lourd en mémoire) : seul le canvas rendu est gardé.
      void loading.destroy();
    }
  } else {
    const img = await loadImageElement(url);
    const scale = Math.min(1, maxWidth / img.naturalWidth);
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  }
  return canvas;
}

async function blobToCanvas(image: PreparedImage): Promise<HTMLCanvasElement> {
  const objectUrl = URL.createObjectURL(image.blob);
  try {
    const img = await loadImageElement(objectUrl);
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas indisponible');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/** Prépare (et conserve sur l'appareil) le rendu d'un plan, sans le garder en mémoire : sert le préchargement. */
export async function preparePlanForExport(fileUrl: string, maxWidth = PLAN_EXPORT_WIDTH): Promise<void> {
  if (!isCacheableRef(fileUrl)) return;
  await getPreparedImage(exportImageKey('plan', fileUrl, maxWidth), async () => {
    const canvas = await renderPlanSource(fileUrl, maxWidth);
    return { blob: await canvasToJpegBlob(canvas, PLAN_JPEG_QUALITY), width: canvas.width, height: canvas.height };
  });
}

export interface PlanMarker {
  x: number;
  y: number;
  label: string;
  /** `#rrggbb` : couleur du responsable de la réserve. Sans elle, la pastille sombre d'origine. */
  couleur?: string;
}

const COULEUR_REPERE_DEFAUT = '#1f2937';

/**
 * Dessine un repère numéroté : une pastille à bord blanc et filet sombre, le numéro en blanc ou en
 * noir selon la couleur (lisible sur un plan quel que soit le fond). La couleur est celle du
 * responsable de la réserve ; sans elle, la pastille sombre d'origine.
 */
export function drawMarker(ctx: CanvasRenderingContext2D, cx: number, cy: number, label: string, radius: number, couleur: string = COULEUR_REPERE_DEFAUT) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fillStyle = couleur;
  ctx.fill();
  const bord = Math.max(1.5, radius * 0.18);
  ctx.lineWidth = bord;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();
  // Filet sombre à l'extérieur : une pastille claire reste visible sur le fond blanc d'un plan.
  ctx.beginPath();
  ctx.arc(cx, cy, radius + bord / 2, 0, Math.PI * 2);
  ctx.lineWidth = Math.max(1, radius * 0.06);
  ctx.strokeStyle = 'rgba(17, 24, 39, 0.55)';
  ctx.stroke();
  ctx.fillStyle = texteSurCouleur(couleur);
  ctx.font = `bold ${Math.round(radius * (label.length > 2 ? 0.85 : 1.1))}px Helvetica, Arial, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, cx, cy + radius * 0.05);
  ctx.restore();
}

/** Le plan entier, tous les repères posés dessus, en data URL JPEG. */
export async function renderPlanWithMarkers(fileUrl: string, markers: PlanMarker[], maxWidth = 1800): Promise<{ dataUrl: string; width: number; height: number }> {
  const source = await renderPlanToCanvas(fileUrl, maxWidth);
  const canvas = document.createElement('canvas');
  canvas.width = source.width;
  canvas.height = source.height;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(source, 0, 0);
  const radius = Math.max(10, Math.round(source.width / 90));
  for (const m of markers) {
    drawMarker(ctx, (m.x / 100) * source.width, (m.y / 100) * source.height, m.label, radius, m.couleur);
  }
  return { dataUrl: canvas.toDataURL('image/jpeg', 0.85), width: canvas.width, height: canvas.height };
}

/**
 * Un extrait carré du plan autour d'un repère (une fenêtre de `windowPct` %
 * de la largeur du plan), le repère dessiné au centre. Sert la fiche d'une
 * réserve et sa vignette dans l'export.
 */
export async function renderPlanExcerpt(fileUrl: string, x: number, y: number, label: string, opts: { windowPct?: number; size?: number; couleur?: string } = {}): Promise<string> {
  const source = await renderPlanToCanvas(fileUrl);
  const windowPct = opts.windowPct ?? 22;
  const size = opts.size ?? 600;
  const win = Math.round((windowPct / 100) * source.width);
  const half = win / 2;
  const cx = (x / 100) * source.width;
  const cy = (y / 100) * source.height;
  // La fenêtre reste dans le plan : un repère près d'un bord décale la
  // fenêtre plutôt que de la remplir de vide.
  const sx = Math.min(Math.max(0, cx - half), Math.max(0, source.width - win));
  const sy = Math.min(Math.max(0, cy - half), Math.max(0, source.height - win));
  const sw = Math.min(win, source.width);
  const sh = Math.min(win, source.height);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = Math.round(size * (sh / sw));
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  const scale = canvas.width / sw;
  drawMarker(ctx, (cx - sx) * scale, (cy - sy) * scale, label, Math.max(14, size / 22), opts.couleur);
  ctx.strokeStyle = '#9ca3af';
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, canvas.width - 2, canvas.height - 2);
  return canvas.toDataURL('image/jpeg', 0.85);
}

export { PHOTO_EXPORT_MAX_SIDE } from './exportImageCache';
const PHOTO_JPEG_QUALITY = 0.82;

async function compressPhoto(fileUrl: string, maxSide: number): Promise<PreparedImage | null> {
  const url = await resolveSignedUrl(fileUrl);
  const img = await loadImageElement(url);
  const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return { blob: await canvasToJpegBlob(canvas, PHOTO_JPEG_QUALITY), width: canvas.width, height: canvas.height };
}

/** Prépare (et conserve sur l'appareil) la version allégée d'une photo : sert le préchargement. */
export async function preparePhotoForExport(fileUrl: string, maxSide = PHOTO_EXPORT_MAX_SIDE): Promise<void> {
  if (!isCacheableRef(fileUrl)) return;
  await getPreparedImage(exportImageKey('photo', fileUrl, maxSide), () => compressPhoto(fileUrl, maxSide));
}

/**
 * Charge une photo (référence de bucket privé) en data URL JPEG, réduite à
 * `maxSide` px : assez pour une vignette de 45 mm dans un PDF, sans y
 * embarquer la photo originale de plusieurs Mo.
 *
 * `cache: true` (photos de réserve, dont la référence ne désigne jamais un autre contenu) : la
 * version réduite est conservée sur l'appareil (exportImageCache.ts), un export suivant ou une
 * photo déjà préparée pendant l'inactivité ne retélécharge rien. Sans elle (image de page de
 * garde, de planche...), le comportement d'origine : une image remplaçable n'est jamais figée.
 */
export async function loadPhotoDataUrl(fileUrl: string, maxSide = PHOTO_EXPORT_MAX_SIDE, opts: { cache?: boolean } = {}): Promise<{ dataUrl: string; width: number; height: number } | null> {
  try {
    const prepared = opts.cache && isCacheableRef(fileUrl)
      ? await getPreparedImage(exportImageKey('photo', fileUrl, maxSide), () => compressPhoto(fileUrl, maxSide))
      : await compressPhoto(fileUrl, maxSide);
    if (!prepared) return null;
    return { dataUrl: await blobToDataUrl(prepared.blob), width: prepared.width, height: prepared.height };
  } catch {
    return null;
  }
}
