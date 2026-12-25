import { cn } from '../../lib/utils';

interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  /** Explication affichée sous le libellé et lue avec lui. */
  hint?: string;
  disabled?: boolean;
  className?: string;
}

/** Interrupteur : son effet est immédiat, sans bouton « Enregistrer ». Toute la ligne se clique. */
export function Switch({ checked, onChange, label, hint, disabled, className }: SwitchProps) {
  return (
    <button
      type="button" role="switch" aria-checked={checked} disabled={disabled} onClick={() => onChange(!checked)}
      className={cn('flex items-start gap-2.5 py-1 text-left disabled:opacity-60 pointer-coarse:min-h-11', className)}
    >
      <span
        aria-hidden
        className="mt-px flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors motion-reduce:transition-none"
        style={{ background: checked ? 'var(--tblr-primary)' : 'var(--tblr-muted)' }}
      >
        <span className={cn('h-4 w-4 rounded-full bg-white transition-transform motion-reduce:transition-none', checked && 'translate-x-4')} />
      </span>
      <span className="min-w-0">
        <span className="block text-[0.8125rem] font-semibold text-[var(--tblr-text)]">{label}</span>
        {hint && <span className="mt-0.5 block text-xs text-[var(--tblr-muted)]">{hint}</span>}
      </span>
    </button>
  );
}
