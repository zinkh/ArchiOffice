import { useSyncExternalStore } from 'react';
import { MeetingRecorder } from './meetingRecorder';
import { recordingDrafts, type MeetingRecordingDraft } from './meetingRecordingDrafts';

// L'enregistrement vit ici, hors de tout composant : quitter l'écran (autre onglet du chantier, autre
// compte rendu, autre page) ne coupe donc plus le microphone. Seuls l'arrêt explicite, la fermeture de la
// page, un changement de compte ou de cabinet, ou une coupure du micro y mettent fin.

export interface ActiveRecording {
  key: string;
  phase: 'starting' | 'recording';
  startedAt: number;
  /** Adresse de l'écran où l'enregistrement a démarré, pour y revenir depuis le bandeau. */
  href: string;
  /** Vrai quand un panneau est affiché pour cet enregistrement. */
  attached: boolean;
  error: string;
}

interface Sink { onSnapshot: (segments: Blob[]) => void }

let recorder: MeetingRecorder | null = null;
let current: ActiveRecording | null = null;
let draft: MeetingRecordingDraft | null = null;
let latestSegments: Blob[] = [];
let sink: Sink | null = null;
let writes: Promise<unknown> = Promise.resolve();
const listeners = new Set<() => void>();

function publish(next: ActiveRecording | null) {
  current = next;
  listeners.forEach(listener => listener());
}

// Relit l'état courant sans le rétrécissement de type fait par les gardes ci-dessus.
function snapshotNow(): ActiveRecording | null { return current; }

const preventClose = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
const onPageHide = () => stopRecording();

function watchPage(on: boolean) {
  if (typeof window === 'undefined') return;
  const method = on ? 'addEventListener' : 'removeEventListener';
  window[method]('beforeunload', preventClose);
  window[method]('pagehide', onPageHide);
}

// Sans panneau affiché, c'est le contrôleur qui sauvegarde l'audio reçu (une sauvegarde à la fois).
function persistDetached(segments: Blob[]) {
  if (!draft) return;
  const snapshot = { ...draft, segments };
  draft = snapshot;
  writes = writes.catch(() => {}).then(() => recordingDrafts.put(snapshot)).catch(() => {
    if (current) publish({ ...current, error: 'Sauvegarde sur cet appareil impossible. Téléchargez l’audio avant de quitter.' });
  });
}

export async function startRecording(key: string, base: MeetingRecordingDraft): Promise<void> {
  if (recorder || current) throw new Error(current?.key === key ? 'Un enregistrement est déjà en cours.' : 'Un enregistrement est déjà en cours pour une autre réunion.');
  draft = base;
  latestSegments = [];
  const href = typeof window === 'undefined' ? '/' : window.location.pathname + window.location.search;
  publish({ key, phase: 'starting', startedAt: Date.now(), href, attached: !!sink, error: '' });
  const instance = new MeetingRecorder(
    segments => {
      latestSegments = segments;
      if (sink) { if (draft) draft = { ...draft, segments }; sink.onSnapshot(segments); } else persistDetached(segments);
    },
    () => { if (recorder === instance) { recorder = null; draft = null; watchPage(false); publish(null); } },
    message => { if (current) publish({ ...current, error: message }); },
  );
  recorder = instance;
  try {
    await instance.start();
    const live = snapshotNow();
    if (recorder === instance && live) { watchPage(true); publish({ ...live, phase: 'recording', startedAt: Date.now() }); }
  } catch (error) {
    if (recorder === instance) { recorder = null; draft = null; publish(null); }
    throw error;
  }
}

export function stopRecording() { recorder?.stop(); }

/** Le panneau d'une réunion s'affiche : il reçoit l'audio en direct et se charge de le sauvegarder. */
export function attachRecordingSink(next: Sink): () => void {
  sink = next;
  if (current) publish({ ...current, attached: true });
  if (recorder && latestSegments.length) next.onSnapshot(latestSegments);
  return () => {
    if (sink !== next) return;
    sink = null;
    if (current) publish({ ...current, attached: false });
  };
}

/** Le panneau garde le brouillon à jour : le contrôleur s'en sert pour sauvegarder quand le panneau est fermé. */
export function rememberDraft(next: MeetingRecordingDraft) {
  if (current && current.key === next.key) draft = next;
}

export function recordedSegments(key: string): Blob[] | undefined {
  return current?.key === key ? latestSegments : undefined;
}

/** Attend que les dernières sauvegardes faites hors du panneau soient écrites. */
export function flushRecordingWrites() { return writes.catch(() => {}); }

export function useActiveRecording(): ActiveRecording | null {
  return useSyncExternalStore(
    listener => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    () => current,
    () => null,
  );
}
