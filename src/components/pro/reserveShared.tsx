// Ce que la liste des réserves (ReserveTracker) et la fiche d'une réserve
// (ReserveDetail) partagent : le vocabulaire des statuts, la pastille de
// statut, le calcul du retard et l'extrait de plan autour du repère.
import { useEffect, useState } from 'react';
import { cn } from '../../lib/utils';
import { renderPlanExcerpt } from '../../lib/planRender';
import { SignedImage } from '../SignedImage';
import { photoDisplaySrc } from '../../lib/reservePhotoQueue';
import type { Reserve, GpaReserve, ReservePhoto } from '../../types';

export type ReserveLike = Reserve | GpaReserve;
export type ReserveStatus = ReserveLike['status'];

export const RESERVE_STATUSES: ReserveStatus[] = [
  'A faire', 'En cours', 'Levée', "Refusée par l'entreprise", 'Quitus Transmis', 'Levée refusée par le MOE', 'Pour mémoire',
];

/** Clé i18n d'un statut : la valeur reste stockée en français, seul l'affichage se traduit. */
const RESERVE_STATUS_KEYS: Record<ReserveStatus, string> = {
  'A faire': 'reserve_status_todo',
  'En cours': 'reserve_status_in_progress',
  'Levée': 'reserve_status_lifted',
  "Refusée par l'entreprise": 'reserve_status_refused_company',
  'Quitus Transmis': 'reserve_status_discharge_sent',
  'Levée refusée par le MOE': 'reserve_status_lift_refused',
  'Pour mémoire': 'reserve_status_for_record',
};
export const reserveStatusKey = (status: string): string | null =>
  RESERVE_STATUS_KEYS[status as ReserveStatus] ?? null;

export const isReserveClosed = (r: Pick<ReserveLike, 'status'>) => r.status === 'Levée' || r.status === 'Quitus Transmis';

/** Point noté au dossier, sans travaux à exécuter dans un délai : jamais en retard ni urgent, mais pas levé pour autant. */
export const isReserveForRecord = (r: Pick<ReserveLike, 'status'>) => r.status === 'Pour mémoire';

/** Jours de retard (0 si à l'heure, levée ou pour mémoire). */
export function reserveOverdueDays(r: Pick<ReserveLike, 'status' | 'due_date'>): number {
  if (isReserveClosed(r) || isReserveForRecord(r) || !r.due_date) return 0;
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const due = new Date(r.due_date); due.setHours(0, 0, 0, 0);
  if (isNaN(due.getTime()) || due >= today) return 0;
  return Math.floor((today.getTime() - due.getTime()) / 86400000);
}

export function statusPillClass(status: ReserveStatus): string {
  return cn(
    'border-none rounded-full text-[0.6875rem] font-bold uppercase tracking-wider px-2 py-1 outline-none cursor-pointer',
    status === 'Levée' ? 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400' :
    status === 'Quitus Transmis' ? 'bg-teal-100 text-teal-700 dark:bg-teal-900/30 dark:text-teal-400' :
    status === 'En cours' ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400' :
    status === "Refusée par l'entreprise" ? 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400' :
    status === 'Levée refusée par le MOE' ? 'bg-pink-100 text-pink-700 dark:bg-pink-900/30 dark:text-pink-400' :
    status === 'Pour mémoire' ? 'bg-zinc-200 text-zinc-700 dark:bg-zinc-700/50 dark:text-zinc-300' :
    'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400',
  );
}

export { parseJsonList } from '../../lib/jsonList';

/** Sélecteur de statut en pastille colorée — le même dans la liste et la fiche. */
export function StatusSelect({ value, onChange, className, label }: { value: ReserveStatus; onChange: (s: ReserveStatus) => void; className?: string; label?: string }) {
  return (
    <select
      className={cn('pill-select', statusPillClass(value), className)}
      title={value}
      aria-label={label}
      value={value}
      onClick={e => e.stopPropagation()}
      onChange={e => onChange(e.target.value as ReserveStatus)}
    >
      {RESERVE_STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
    </select>
  );
}

/**
 * L'extrait du plan autour du repère d'une réserve (rendu par
 * lib/planRender.ts, mis en cache par plan). Rien n'est affiché tant que le
 * rendu n'est pas prêt, et rien du tout si le plan est illisible.
 */
export function PlanExcerpt({ fileUrl, x, y, label, className, couleur }: { fileUrl: string; x: number; y: number; label: string; className?: string; couleur?: string }) {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let cancelled = false;
    setSrc(null); setFailed(false);
    renderPlanExcerpt(fileUrl, x, y, label, { couleur })
      .then(url => { if (!cancelled) setSrc(url); })
      .catch(err => { console.error('[PlanExcerpt]', err); if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [fileUrl, x, y, label, couleur]);
  if (failed) return null;
  if (!src) {
    return <div className={cn('animate-pulse rounded-lg bg-zinc-200 dark:bg-zinc-800', className)} aria-label="Extrait de plan en cours de rendu" />;
  }
  return <img src={src} alt={`Extrait de plan, repère ${label}`} className={cn('rounded-lg border border-[var(--tblr-border)] bg-white', className)} />;
}

/**
 * Une photo de réserve enregistrée, en miniature quand le serveur en a une (liste, grille) : la case
 * de 64 px ne télécharge plus la photo de 1600 px. Si la miniature ne se charge pas, la photo prend
 * le relais. `full` force le fichier complet (aperçu agrandi).
 */
export function ReservePhotoImage({ photo, alt, className, onClick, deferUntilVisible, full }: {
  photo: Pick<ReservePhoto, 'file_url' | 'thumb_url'>;
  alt?: string;
  className?: string;
  onClick?: React.MouseEventHandler<HTMLImageElement>;
  deferUntilVisible?: boolean;
  full?: boolean;
}) {
  const [thumbFailed, setThumbFailed] = useState(false);
  const src = photoDisplaySrc(photo, full || thumbFailed);
  return (
    <SignedImage
      src={src}
      alt={alt}
      className={className}
      onClick={onClick}
      deferUntilVisible={deferUntilVisible}
      onLoadError={photo.thumb_url && src === photo.thumb_url ? () => setThumbFailed(true) : undefined}
    />
  );
}
