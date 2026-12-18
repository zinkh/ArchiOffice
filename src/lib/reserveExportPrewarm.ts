// ── Préparation des images d'export pendant l'inactivité ─────────────────────
// Lancé par ReserveTracker dès que la liste des réserves est affichée : les
// photos (réduites à 900 px) et le rendu des plans sont préparés une image à
// la fois, seulement quand le navigateur est inactif (requestIdleCallback), et
// conservés sur l'appareil (exportImageCache.ts). L'export PDF et la diffusion
// par e-mail les y trouvent ensuite, sans réseau ni recompression.
//
// Discrétion : rien pendant une saisie ou un défilement (le navigateur ne
// donne pas de temps libre), rien hors ligne, ni en mode « économie de
// données », ni onglet masqué. Une image déjà prête ne coûte qu'une lecture
// locale.
import type { Plan, ReservePhoto } from '../types';
import { exportImageKey, hasPreparedImage, isCacheableRef, PHOTO_EXPORT_MAX_SIDE, PLAN_EXPORT_WIDTH } from './exportImageCache';

export interface PrewarmJob {
  kind: 'plan' | 'photo';
  fileUrl: string;
}

interface PrewarmReserve {
  plan_id?: string | null;
  x?: number | null;
  y?: number | null;
  photos?: unknown;
}

/**
 * Les images à préparer, plans d'abord (le rendu d'un PDF de plan est le plus long, et sert toutes
 * les fiches qui s'y rapportent), puis les photos dans l'ordre des réserves, sans doublon.
 */
export function prewarmJobs(reserves: PrewarmReserve[], plans: Pick<Plan, 'id' | 'file_url'>[]): PrewarmJob[] {
  const planById = new Map(plans.map(p => [p.id, p]));
  const jobs: PrewarmJob[] = [];
  const seen = new Set<string>();
  const add = (kind: PrewarmJob['kind'], fileUrl: string | null | undefined) => {
    if (!isCacheableRef(fileUrl)) return;
    const key = `${kind}:${fileUrl}`;
    if (seen.has(key)) return;
    seen.add(key);
    jobs.push({ kind, fileUrl });
  };
  for (const r of reserves) {
    if (r.plan_id && r.x != null && r.y != null) add('plan', planById.get(r.plan_id)?.file_url);
  }
  for (const r of reserves) {
    const photos = Array.isArray(r.photos) ? (r.photos as ReservePhoto[]) : [];
    for (const p of photos) if (!p.pendingSync) add('photo', p.file_url);
  }
  return jobs;
}

type IdleDeadlineLike = { timeRemaining: () => number; didTimeout?: boolean };
type IdleScheduler = (cb: (deadline: IdleDeadlineLike) => void) => () => void;

const defaultScheduler: IdleScheduler = (cb) => {
  const w = typeof window !== 'undefined' ? (window as any) : null;
  if (w?.requestIdleCallback) {
    const id = w.requestIdleCallback(cb, { timeout: 30_000 });
    return () => w.cancelIdleCallback?.(id);
  }
  // Safari : pas de requestIdleCallback. Un temps mort de 2 s, puis un créneau court.
  const id = setTimeout(() => cb({ timeRemaining: () => 15 }), 2000);
  return () => clearTimeout(id);
};

function conditionsDefavorables(): boolean {
  if (typeof navigator !== 'undefined') {
    if (navigator.onLine === false) return true;
    if ((navigator as any).connection?.saveData) return true;
  }
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return true;
  return false;
}

export interface PrewarmDeps {
  preparePlan: (fileUrl: string) => Promise<void>;
  preparePhoto: (fileUrl: string) => Promise<void>;
  isReady?: (job: PrewarmJob) => Promise<boolean>;
  schedule?: IdleScheduler;
  shouldPause?: () => boolean;
  /** Temps libre minimal (ms) pour lancer une image. */
  minIdleMs?: number;
}

/**
 * Prépare les images une par une pendant l'inactivité. Rend une fonction d'arrêt (démontage de la
 * liste, changement d'affaire). Les échecs sont ignorés : l'export refera le travail au besoin.
 */
export function scheduleIdlePrewarm(jobs: PrewarmJob[], deps: PrewarmDeps): () => void {
  const schedule = deps.schedule ?? defaultScheduler;
  const shouldPause = deps.shouldPause ?? conditionsDefavorables;
  const minIdle = deps.minIdleMs ?? 8;
  const isReady = deps.isReady ?? ((job: PrewarmJob) => hasPreparedImage(exportImageKey(job.kind, job.fileUrl, job.kind === 'plan' ? PLAN_EXPORT_WIDTH : PHOTO_EXPORT_MAX_SIDE)));
  let index = 0;
  let stopped = false;
  let cancel: (() => void) | null = null;

  const next = () => {
    if (stopped || index >= jobs.length) return;
    cancel = schedule(async (deadline) => {
      cancel = null;
      if (stopped) return;
      if (shouldPause() || (deadline.timeRemaining() < minIdle && !deadline.didTimeout)) { next(); return; }
      const job = jobs[index++];
      try {
        if (!(await isReady(job))) {
          await (job.kind === 'plan' ? deps.preparePlan(job.fileUrl) : deps.preparePhoto(job.fileUrl));
        }
      } catch {
        // Au meilleur effort.
      }
      next();
    });
  };
  next();
  return () => { stopped = true; cancel?.(); };
}
