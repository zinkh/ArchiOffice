import clsx from 'clsx';
import type { ButtonHTMLAttributes, ReactNode } from 'react';

/** Teintes de la palette de données (`--kb-*`, claires et sombres) : aucune ne reprend une couleur d'état. */
export type ActionTone = 'gris' | 'bleu' | 'ciel' | 'sarcelle' | 'olive' | 'ocre' | 'violet' | 'brun';

interface Props extends ButtonHTMLAttributes<HTMLButtonElement> {
  icon: ReactNode;
  label: string;
  tone?: ActionTone;
}

/**
 * Bouton du « Plan d'actions » de la fiche affaire : pastille colorée et libellé. En ligne sur téléphone et
 * tablette, empilés dans la colonne étroite du bureau (xl). Seul dans sa grille, il en prend toute la largeur.
 */
export function ActionTile({ icon, label, tone = 'gris', className, ...props }: Props) {
  return (
    <button type="button" {...props}
      className={clsx(
        'min-w-0 min-h-14 flex items-center gap-2.5 p-2 rounded-lg border text-left only:col-span-2 transition-colors hover:bg-[var(--tblr-surface-2)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--tblr-primary)] disabled:opacity-50',
        'xl:flex-col xl:justify-center xl:gap-1.5 xl:text-center',
        className,
      )}
      style={{ borderColor: 'var(--tblr-border)' }}>
      <span aria-hidden className="shrink-0 w-9 h-9 flex items-center justify-center rounded-lg"
        style={{ background: `var(--kb-${tone}-bg)`, color: `var(--kb-${tone}-fg)` }}>
        {icon}
      </span>
      <span className="min-w-0 text-[0.8125rem] xl:text-[0.6875rem] font-medium leading-tight" style={{ color: 'var(--tblr-text)' }}>{label}</span>
    </button>
  );
}
