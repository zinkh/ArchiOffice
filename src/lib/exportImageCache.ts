// ── Cache des images prêtes pour l'export PDF ────────────────────────────────
// L'export des réserves (reservesExport.ts) imprime pour chaque fiche des
// photos réduites et un extrait de plan. Sans cache, chaque export (et chaque
// destinataire d'une diffusion par e-mail, chaque lot d'un export « par lot »)
// redemandait une URL signée, retéléchargeait chaque photo, la décodait et la
// recompressait, une à une : plusieurs minutes pour un OPR de 150 réserves.
//
// Les versions allégées (photo à 900 px, rendu de la première page d'un plan)
// sont donc gardées sur l'appareil, dans une base IndexedDB à part
// (`archioffice-export-images`, sans toucher au schéma de src/db.ts), et
// préparées à l'avance pendant que l'application n'est pas utilisée
// (`planifierPrechargementInactif`, lancé par ReserveTracker).
//
// Clé = référence du fichier + taille. Une référence de photo ou de plan ne
// désigne jamais un autre contenu (chemin unique par photo et par plan, voir
// server/reservePhotos.ts et server/routes/plans.ts) : une image remplacée a
// une nouvelle référence, donc une nouvelle clé, et l'ancienne entrée finit
// évincée (ancienneté ou nombre maximal d'entrées). Les chemins commencent par
// l'identifiant du cabinet ; le cache est de plus vidé à la bascule de cabinet
// (clearOfflineCache, src/lib/offline.ts).
import Dexie, { type Table } from 'dexie';

export type ExportImageKind = 'photo' | 'plan';

export interface PreparedImage {
  blob: Blob;
  width: number;
  height: number;
}

interface ExportImageEntry extends PreparedImage {
  key: string;
  usedAt: number;
}

/** Taille des photos dans l'export : assez pour une vignette de 45 mm. */
export const PHOTO_EXPORT_MAX_SIDE = 900;
/** Largeur du rendu d'un plan (extraits de fiche et annexe). */
export const PLAN_EXPORT_WIDTH = 1800;

/** Au-delà, les entrées les moins récemment utilisées sont retirées. */
export const MAX_ENTRIES = 1500;
/** Une entrée inutilisée depuis plus longtemps est retirée. */
export const MAX_AGE_MS = 60 * 24 * 3600_000;
/** Faute d'IndexedDB (tests, navigation privée stricte) : un cache en mémoire, borné. */
const MAX_MEMORY_ENTRIES = 300;

export function exportImageKey(kind: ExportImageKind, fileUrl: string, size: number): string {
  return `${kind}:${size}:${fileUrl}`;
}

/** Une référence serveur stable ; pas un aperçu local (`blob:`) ni une image déjà en ligne (`data:`). */
export function isCacheableRef(fileUrl: string | null | undefined): fileUrl is string {
  return !!fileUrl && !/^(blob|data):/i.test(fileUrl);
}

/**
 * Clés à retirer : les entrées plus vieilles que `maxAgeMs`, puis les moins récemment utilisées
 * au-delà de `max`.
 */
export function entriesToEvict(entries: { key: string; usedAt: number }[], now: number, max = MAX_ENTRIES, maxAgeMs = MAX_AGE_MS): string[] {
  const expired = entries.filter(e => now - e.usedAt > maxAgeMs).map(e => e.key);
  const expiredSet = new Set(expired);
  const kept = entries.filter(e => !expiredSet.has(e.key)).sort((a, b) => b.usedAt - a.usedAt);
  return [...expired, ...kept.slice(max).map(e => e.key)];
}

// ── Stockage ─────────────────────────────────────────────────────────────────

class ExportImageDb extends Dexie {
  images!: Table<ExportImageEntry, string>;
  constructor() {
    super('archioffice-export-images');
    this.version(1).stores({ images: 'key, usedAt' });
  }
}

let database: ExportImageDb | null | undefined;
function getDb(): ExportImageDb | null {
  if (database !== undefined) return database;
  try {
    database = typeof indexedDB === 'undefined' ? null : new ExportImageDb();
  } catch {
    database = null;
  }
  return database;
}

const memory = new Map<string, PreparedImage>();
const inFlight = new Map<string, Promise<PreparedImage | null>>();
let writesSinceEviction = 0;

async function readStored(key: string): Promise<PreparedImage | null> {
  const db = getDb();
  if (!db) return memory.get(key) ?? null;
  try {
    const entry = await db.images.get(key);
    if (!entry) return null;
    // Date d'usage rafraîchie au plus une fois par jour : pas d'écriture à chaque lecture.
    if (Date.now() - entry.usedAt > 24 * 3600_000) void db.images.update(key, { usedAt: Date.now() }).catch(() => {});
    return { blob: entry.blob, width: entry.width, height: entry.height };
  } catch {
    return null;
  }
}

async function store(key: string, image: PreparedImage): Promise<void> {
  const db = getDb();
  if (!db) {
    if (memory.size >= MAX_MEMORY_ENTRIES) {
      const oldest = memory.keys().next().value;
      if (oldest !== undefined) memory.delete(oldest);
    }
    memory.set(key, image);
    return;
  }
  try {
    await db.images.put({ key, ...image, usedAt: Date.now() });
    if (++writesSinceEviction >= 50) {
      writesSinceEviction = 0;
      const all = await db.images.orderBy('usedAt').keys() as string[];
      if (all.length > MAX_ENTRIES * 0.9) {
        const entries = await db.images.toCollection().toArray(e => e.map(({ key: k, usedAt }) => ({ key: k, usedAt })));
        const evict = entriesToEvict(entries, Date.now());
        if (evict.length) await db.images.bulkDelete(evict);
      } else {
        await db.images.where('usedAt').below(Date.now() - MAX_AGE_MS).delete();
      }
    }
  } catch (err) {
    // Quota atteint ou base indisponible : l'image sert quand même à l'export en cours.
    console.warn('[exportImageCache] Image non conservée :', err);
  }
}

/**
 * L'image prête pour l'export : lue sur l'appareil si elle y est, sinon produite par `produce`
 * (téléchargement, décodage, réduction) puis conservée. Deux demandes simultanées de la même clé
 * partagent le même travail.
 */
export function getPreparedImage(key: string, produce: () => Promise<PreparedImage | null>): Promise<PreparedImage | null> {
  const pending = inFlight.get(key);
  if (pending) return pending;
  const work = (async () => {
    const stored = await readStored(key);
    if (stored) return stored;
    const produced = await produce();
    if (produced) await store(key, produced);
    return produced;
  })().finally(() => { inFlight.delete(key); });
  inFlight.set(key, work);
  return work;
}

/** Vrai si l'image est déjà prête sur l'appareil (le préchargement passe alors à la suivante sans réseau). */
export async function hasPreparedImage(key: string): Promise<boolean> {
  const db = getDb();
  if (!db) return memory.has(key);
  try { return (await db.images.where('key').equals(key).count()) > 0; } catch { return false; }
}

/** Vide le cache (bascule de cabinet). */
export async function clearExportImageCache(): Promise<void> {
  memory.clear();
  const db = getDb();
  if (!db) return;
  try { await db.images.clear(); } catch { /* rien à vider */ }
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('Lecture impossible'));
    reader.readAsDataURL(blob);
  });
}

export function canvasToJpegBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('Compression impossible'))), 'image/jpeg', quality);
  });
}
