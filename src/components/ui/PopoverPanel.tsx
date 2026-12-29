import type { ComponentPropsWithoutRef } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { cn } from '../../lib/utils';

interface PopoverPanelProps extends ComponentPropsWithoutRef<typeof Popover.Content> {
  /** Largeur minimale en pixels ; sinon le panneau prend la largeur de son ancre. */
  minWidth?: number;
}

/**
 * Panneau flottant commun aux sélecteurs, à placer dans un `Popover.Root`.
 * Radix le pose dans <body>, le retourne vers le haut quand la place manque,
 * suit le défilement et consomme Échap (la fenêtre du dessous reste ouverte).
 * `useDialogFocus` lui laisse la touche Tab tant que le focus est dedans.
 */
export function PopoverPanel({ minWidth = 0, className, style, children, ...props }: PopoverPanelProps) {
  return (
    <Popover.Portal>
      <Popover.Content
        align="start"
        sideOffset={4}
        collisionPadding={8}
        hideWhenDetached
        {...props}
        className={cn('z-[9999] flex flex-col overflow-hidden rounded border shadow-lg outline-none', className)}
        style={{
          width: `max(var(--radix-popover-trigger-width), ${minWidth}px)`,
          maxWidth: 'calc(100vw - 16px)',
          maxHeight: 'min(18.75rem, var(--radix-popover-content-available-height))',
          background: 'var(--tblr-surface)',
          borderColor: 'var(--tblr-border)',
          color: 'var(--tblr-text)',
          ...style,
        }}
      >
        {children}
      </Popover.Content>
    </Popover.Portal>
  );
}
