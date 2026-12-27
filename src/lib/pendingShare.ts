// Partages reçus d'Android, déposés dans IndexedDB par le service worker (public/push-sw.js, même base et même
// magasin) et traités par src/pages/ShareTarget.tsx.
//
// Un partage traité n'est pas effacé : son contenu l'est, mais une trace garde ce qu'il est devenu. L'adresse
// /share-target?shareId=... peut se rouvrir (bouton Retour, application relancée par Android) : sans cette trace,
// l'écran annonçait « Ce partage n'est plus disponible » juste après un partage réussi.

const DB_NAME = 'archioffice-share-target';
const DB_VERSION = 1;
const STORE = 'shares';
const HANDLED_KEPT_MS = 30 * 24 * 60 * 60 * 1000;

export interface StoredSharedFile {
  name: string;
  type: string;
  lastModified: number;
  blob: Blob;
}

export interface PendingShare {
  id: string;
  createdAt: number;
  title: string;
  text: string;
  url: string;
  files: StoredSharedFile[];
}

export interface HandledShare {
  id: string;
  handledAt: number;
  /** Écran où le partage a été rangé. */
  destination: string;
}

export const isHandledShare = (record: PendingShare | HandledShare): record is HandledShare => 'handledAt' in record;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE, { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Impossible d’ouvrir le stockage du partage.'));
  });
}

export async function readShare(id: string): Promise<PendingShare | HandledShare | null> {
  const db = await openDb();
  try {
    return await new Promise((resolve, reject) => {
      const request = db.transaction(STORE, 'readonly').objectStore(STORE).get(id);
      request.onsuccess = () => resolve((request.result as PendingShare | HandledShare | undefined) ?? null);
      request.onerror = () => reject(request.error || new Error('Impossible de lire le partage.'));
    });
  } finally {
    db.close();
  }
}

/** Remplace le contenu du partage par la trace de son traitement, et retire les traces anciennes. */
export async function markShareHandled(id: string, destination: string, now = Date.now()): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      store.put({ id, handledAt: now, destination } satisfies HandledShare);
      store.openCursor().onsuccess = event => {
        const cursor = (event.target as IDBRequest<IDBCursorWithValue | null>).result;
        if (!cursor) return;
        const record = cursor.value as PendingShare | HandledShare;
        if (isHandledShare(record) && now - record.handledAt > HANDLED_KEPT_MS) cursor.delete();
        cursor.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Impossible de clore le partage.'));
      tx.onabort = () => reject(tx.error || new Error('Clôture du partage annulée.'));
    });
  } finally {
    db.close();
  }
}

export function shareText(share: PendingShare): string {
  return [share.title, share.text, share.url].filter(Boolean).join('\n').trim();
}

// Android place presque toujours le lien dans `text` (pas dans `url`), parfois
// entouré de texte. Les liens doivent figurer dans le MESSAGE envoyé à l'agent :
// son outil fetch_url n'est autorisé que sur une URL donnée par l'utilisateur
// dans la conversation, pas sur celle qui dort dans un fichier joint.
export function sharedLinks(share: PendingShare): string[] {
  const found = [share.url, share.text, share.title]
    .filter(Boolean)
    .flatMap(v => v.match(/https?:\/\/[^\s<>"')]+/gi) ?? []);
  return [...new Set(found)];
}

/** Titre lisible d'un partage : celui d'Android, sinon le texte qui accompagne le lien. */
export function shareTitle(share: PendingShare): string {
  const withoutLinks = (value: string) => value.replace(/https?:\/\/\S+/gi, ' ').replace(/\s+/g, ' ').trim();
  return (withoutLinks(share.title) || withoutLinks(share.text)).slice(0, 240);
}

export function agentDraft(share: PendingShare): string {
  const links = sharedLinks(share);
  return links.length > 0
    ? `Voici un lien partagé depuis Android, lis-le avec fetch_url : ${links.join(' ')} `
    : 'Voici le contenu partagé depuis Android. ';
}

export function materializeFiles(share: PendingShare): File[] {
  const files = share.files.map(file => new File(
    [file.blob],
    file.name || 'partage',
    { type: file.type || file.blob.type || 'application/octet-stream', lastModified: file.lastModified || Date.now() },
  ));
  if (files.length > 0) return files;

  const text = shareText(share);
  if (!text) return [];
  const safeTitle = (share.title || 'partage')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'partage';
  return [new File([text + '\n'], `${safeTitle}.txt`, { type: 'text/plain' })];
}

export interface InspirationDeposit { fields: Record<string, string>; file: File | null }

/**
 * Références d'inspiration tirées d'un partage : une par image, sinon une par lien (le serveur va chercher le
 * visuel de la page, `fetch_preview`). Les identifiants viennent du partage : recommencer après une coupure ne
 * crée pas de doublon, la route rend alors la référence déjà créée.
 */
export function inspirationDeposits(share: PendingShare, files: File[], options: { projectId: string; tags: string[] }): InspirationDeposit[] {
  const links = sharedLinks(share);
  const title = shareTitle(share);
  const common: Record<string, string> = {
    ...(options.projectId ? { project_id: options.projectId } : { general: '1' }),
    ...(options.tags.length ? { tags: JSON.stringify(options.tags) } : {}),
    ...(title ? { title } : {}),
  };
  const images = files.filter(file => file.type.startsWith('image/'));
  if (images.length > 0) {
    return images.map((file, index) => ({
      file, fields: { ...common, id: `${share.id}-${index}`, ...(links[0] ? { source_url: links[0] } : {}) },
    }));
  }
  return links.map((link, index) => ({
    file: null, fields: { ...common, id: `${share.id}-${index}`, source_url: link, fetch_preview: '1' },
  }));
}
