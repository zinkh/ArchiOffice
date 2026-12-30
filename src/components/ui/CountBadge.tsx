import type { CSSProperties } from 'react';

export interface CountBadgeData {
  value: number;
  /** Libellé complet, en infobulle et pour un lecteur d'écran (« 12 remarques non levées »). */
  label: string;
  /** Couleur de la palette des étiquettes (`--kb-<tone>-*`). */
  tone: 'bleu' | 'ocre' | 'brique';
}

/** Pastille de compteur colorée d'un onglet. */
export function CountBadge({ value, label, tone }: CountBadgeData) {
  const style: CSSProperties = { background: `var(--kb-${tone}-bg)`, color: `var(--kb-${tone}-fg)` };
  return (
    <span title={label} className="inline-flex items-center justify-center min-w-5 h-5 px-1.5 rounded-full text-[0.6875rem] font-semibold tabular-nums leading-none shrink-0" style={style}>
      <span aria-hidden>{value}</span>
      <span className="sr-only">{label}</span>
    </span>
  );
}
