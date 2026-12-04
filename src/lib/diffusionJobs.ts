// Envois de comptes-rendus en cours, hors de tout écran : la personne ferme la fenêtre de diffusion, change
// d'onglet ou d'affaire, et l'avancement reste visible (DiffusionProgressCard, monté une fois dans l'en-tête).
import { useSyncExternalStore } from 'react';

export type DiffusionPhase = 'pdf' | 'upload' | 'sending' | 'done' | 'partial' | 'error';

export interface DiffusionJob {
  id: string;
  reportId: string;
  reportNumber: number | string;
  phase: DiffusionPhase;
  /** Destinataires à joindre (0 tant que le serveur ne l'a pas annoncé). */
  total: number;
  /** Messages traités (envoyés ou en échec). */
  done: number;
  failed: number;
  /** Phrase de fin ou d'erreur. */
  message?: string;
}

let jobs: DiffusionJob[] = [];
const listeners = new Set<() => void>();
const emit = () => listeners.forEach(l => l());

/** Un envoi de ce compte-rendu est-il déjà lancé et pas terminé ? Évite le double envoi au second clic. */
export const isDiffusionActive = (reportId: string): boolean =>
  jobs.some(j => j.reportId === reportId && (j.phase === 'pdf' || j.phase === 'upload' || j.phase === 'sending'));

export function startDiffusionJob(init: Pick<DiffusionJob, 'reportId' | 'reportNumber'>): string {
  const id = `${init.reportId}:${Date.now()}`;
  jobs = [...jobs.filter(j => j.reportId !== init.reportId), { id, ...init, phase: 'pdf', total: 0, done: 0, failed: 0 }];
  emit();
  return id;
}

export function updateDiffusionJob(id: string, patch: Partial<Omit<DiffusionJob, 'id' | 'reportId'>>): void {
  jobs = jobs.map(j => (j.id === id ? { ...j, ...patch } : j));
  emit();
}

export function dismissDiffusionJob(id: string): void {
  jobs = jobs.filter(j => j.id !== id);
  emit();
}

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const getSnapshot = () => jobs;

export const useDiffusionJobs = (): DiffusionJob[] => useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

/** Part d'avancement entre 0 et 1, ou `null` tant qu'elle n'est pas connue (barre indéterminée). */
export function diffusionProgress(job: DiffusionJob): number | null {
  if (job.phase === 'sending' && job.total > 0) return Math.min(1, job.done / job.total);
  if (job.phase === 'done' || job.phase === 'partial') return 1;
  return null;
}

/** Libellé de l'étape en cours. */
export function diffusionLabel(job: DiffusionJob): string {
  switch (job.phase) {
    case 'pdf': return 'Préparation du PDF…';
    case 'upload': return 'Envoi du PDF au serveur…';
    case 'sending': return job.total > 0 ? `Envoi des messages : ${job.done} sur ${job.total}` : 'Envoi des messages…';
    case 'done': return job.message || 'Compte-rendu diffusé.';
    case 'partial': return job.message || 'Diffusion terminée avec des échecs.';
    case 'error': return job.message || 'La diffusion a échoué.';
  }
}
