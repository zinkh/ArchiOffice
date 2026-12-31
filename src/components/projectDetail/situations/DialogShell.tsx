import { useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { IconX } from '@tabler/icons-react';
import { useDialogFocus } from '../../../hooks/useDialogFocus';
import { cn } from '../../../lib/utils';

/**
 * Fenêtre des situations de travaux : même voile et même Échap que les autres
 * fenêtres de la fiche, plein écran sur téléphone (on vérifie une situation sur
 * le chantier aussi bien qu'au bureau).
 */
export function DialogShell({
  open, title, subtitle, onClose, busy, wide, full, actions, tabs, footer, children,
}: {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  /** Pendant un enregistrement : Échap et le voile ne ferment pas. */
  busy?: boolean;
  wide?: boolean;
  /** Espace de travail : presque tout l'écran, fond de page derrière des cartes. */
  full?: boolean;
  /** État et actions, à droite du titre. */
  actions?: ReactNode;
  /** Onglets posés sous le titre. Ils restent visibles pendant le défilement. */
  tabs?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement | null>(null);
  useDialogFocus({ active: open, panelRef, onEscape: () => { if (!busy) onClose(); } });
  if (!open) return null;
  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-stretch sm:items-center justify-center bg-black/50 sm:p-4"
      onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        tabIndex={-1}
        aria-labelledby={titleId}
        className={cn(
          'flex flex-col w-full min-w-0 overflow-hidden outline-none bg-[var(--tblr-surface)] sm:rounded-lg shadow-xl max-h-dvh sm:max-h-[92dvh]',
          full ? 'h-dvh sm:h-[94dvh] sm:max-h-[94dvh] sm:max-w-[84rem]' : wide ? 'sm:max-w-5xl' : 'sm:max-w-xl',
        )}
        style={{ border: '1px solid var(--tblr-border)' }}
      >
        <div className={cn('flex flex-wrap sm:flex-nowrap items-start justify-between gap-2 sm:gap-4 px-4 sm:px-5 shrink-0', tabs ? 'pt-4 pb-2' : 'py-4 border-b border-[var(--tblr-border)]')} style={{ paddingTop: 'max(1rem, env(safe-area-inset-top))' }}>
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="text-base font-bold text-[var(--tblr-text)]">{title}</h2>
            {subtitle && <p className="text-xs text-[var(--tblr-muted)] mt-0.5 break-words">{subtitle}</p>}
          </div>
          {actions && <div className="order-last sm:order-none basis-full sm:basis-auto min-w-0 flex flex-wrap items-center justify-end gap-2 sm:ml-auto">{actions}</div>}
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label={t('situations_travaux_close')}
            className="btn btn-ghost p-1.5 min-h-11 min-w-11 shrink-0 disabled:opacity-40"
          >
            <IconX size={18} />
          </button>
        </div>
        {tabs && <div className="px-2 sm:px-3">{tabs}</div>}
        <div className={cn('flex-1 min-h-0 min-w-0 overflow-y-auto overscroll-contain px-4 sm:px-5 py-4', full && 'bg-[var(--tblr-bg)]')}>{children}</div>
        {footer && (
          <div
            className="flex flex-wrap items-center justify-end gap-2 px-4 shrink-0 sm:px-5 py-3 border-t border-[var(--tblr-border)] bg-[var(--tblr-surface-2)] sm:rounded-b-lg"
            style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}
          >
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

export function Champ({ label, htmlFor, hint, children, className }: {
  label: string; htmlFor: string; hint?: string; children: ReactNode; className?: string;
}) {
  return (
    <div className={cn('space-y-1 min-w-0', className)}>
      <label htmlFor={htmlFor} className="block text-[0.6875rem] font-bold uppercase text-[var(--tblr-muted)]">{label}</label>
      {children}
      {hint && <p className="text-[0.6875rem] text-[var(--tblr-muted)]">{hint}</p>}
    </div>
  );
}

// Classes du système (src/index.css) : un seul bleu d'action, contrôles à
// rayon court, anneau de focus bleu pâle. Pas de bouton noir maison.
export const inputClass = 'tblr-input min-w-0 max-w-full disabled:opacity-60';

export const boutonPrincipal = 'btn btn-primary justify-center min-h-11 lg:min-h-0 font-semibold disabled:opacity-50 disabled:cursor-not-allowed';

export const boutonSecondaire = 'btn btn-secondary justify-center min-h-11 lg:min-h-0 disabled:opacity-50 disabled:cursor-not-allowed';

export const formatEuros = (n: number): string =>
  n.toLocaleString('fr-FR', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2, maximumFractionDigits: 2 });
