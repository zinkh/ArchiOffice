import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { IconInfoCircle } from '@tabler/icons-react';
import { cn } from '../../lib/utils';
import { PopoverPanel } from './PopoverPanel';

const DELAI_FERMETURE_MS = 150;

/**
 * Explication attachée à un libellé. Au survol de la souris elle s'affiche et
 * disparaît ; au clic, au toucher ou au clavier elle reste ouverte jusqu'à Échap
 * ou un clic ailleurs (un `title` ou une infobulle au seul survol est illisible
 * sur téléphone).
 */
export function InfoBulle({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  const [survol, setSurvol] = useState(false);
  const [fixe, setFixe] = useState(false);
  const minuterie = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(minuterie.current), []);

  const entrer = (e: PointerEvent) => { if (e.pointerType === 'mouse') { clearTimeout(minuterie.current); setSurvol(true); } };
  // Le délai laisse le temps de passer de l'icône au texte.
  const sortir = (e: PointerEvent) => { if (e.pointerType === 'mouse') minuterie.current = setTimeout(() => setSurvol(false), DELAI_FERMETURE_MS); };
  const fermer = () => { clearTimeout(minuterie.current); setSurvol(false); setFixe(false); };

  return (
    <Popover.Root open={survol || fixe} onOpenChange={ouvert => { if (!ouvert) fermer(); }}>
      <Popover.Anchor asChild>
        <button
          type="button"
          aria-label={label}
          aria-expanded={survol || fixe}
          onPointerEnter={entrer}
          onPointerLeave={sortir}
          onClick={() => { if (fixe) fermer(); else setFixe(true); }}
          className={cn('relative inline-flex shrink-0 items-center justify-center rounded align-middle text-[var(--tblr-muted)] after:absolute after:-inset-3 hover:text-[var(--tblr-primary)]', className)}
        >
          <IconInfoCircle size={16} aria-hidden />
        </button>
      </Popover.Anchor>
      <PopoverPanel
        minWidth={320}
        aria-label={label}
        onPointerEnter={entrer}
        onPointerLeave={sortir}
        // Le focus reste sur l'icône : l'explication se lit, elle ne se remplit pas.
        onOpenAutoFocus={e => e.preventDefault()}
        onCloseAutoFocus={e => e.preventDefault()}
        onInteractOutside={e => { if ((e.target as Element | null)?.closest?.('button')?.getAttribute('aria-label') === label) e.preventDefault(); }}
        style={{ maxHeight: 'min(38rem, var(--radix-popover-content-available-height))' }}
      >
        <div className="space-y-2 overflow-y-auto p-3 text-sm font-normal normal-case leading-snug tracking-normal">{children}</div>
      </PopoverPanel>
    </Popover.Root>
  );
}
