import { useEffect, useRef, type RefObject } from 'react';

// Shared by ModalShell and ConfirmDialog, so a confirmation can never close
// the form underneath it on the same Escape keypress.
const stack: { panel: HTMLElement }[] = [];
const selector = 'a[href],area[href],button,input,select,textarea,iframe,summary,[tabindex],[contenteditable="true"],audio[controls],video[controls]';

function visible(el: HTMLElement): boolean {
  return el.isConnected && el.getClientRects().length > 0 &&
    !el.closest('[inert], [hidden], [aria-hidden="true"]') &&
    getComputedStyle(el).visibility === 'visible';
}

function tabbables(panel: HTMLElement): HTMLElement[] {
  return Array.from(panel.querySelectorAll<HTMLElement>(selector))
    .filter(el => el.tabIndex >= 0 && !el.matches(':disabled') && visible(el))
    // Native sequential focus visits positive tabindex before tabindex=0.
    .sort((a, b) => (a.tabIndex || Infinity) - (b.tabIndex || Infinity));
}

interface Options {
  active: boolean;
  panelRef: RefObject<HTMLDivElement | null>;
  onEscape: (() => void) | null;
  initialFocus?: () => HTMLElement | null;
}

/** Keyboard containment and restoration for the topmost managed dialog. */
export function useDialogFocus({ active, panelRef, onEscape, initialFocus }: Options) {
  const handlers = useRef({ onEscape, initialFocus });
  handlers.current = { onEscape, initialFocus };

  useEffect(() => {
    if (!active) return;
    const panel = panelRef.current;
    if (!panel) return;
    const entry = { panel };
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    stack.push(entry);
    const target = handlers.current.initialFocus?.();
    (target && visible(target) ? target : panel).focus({ preventScroll: true });

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || stack[stack.length - 1] !== entry) return;
      if (event.key === 'Escape') {
        // A drawing editor owns Escape; let its window-level shortcut run.
        if (!handlers.current.onEscape) return;
        event.preventDefault();
        if (!event.repeat) handlers.current.onEscape();
        return;
      }
      if (event.key !== 'Tab') return;
      // Un `PopoverPanel` ouvert depuis la fenêtre vit dans <body> : Radix y gère Tab.
      if (document.activeElement?.closest('[data-radix-popper-content-wrapper]')) return;
      const items = tabbables(panel);
      const first = items[0], last = items[items.length - 1];
      const current = document.activeElement;
      if (!first || !last) {
        event.preventDefault();
        panel.focus({ preventScroll: true });
      } else if (current === panel || !panel.contains(current)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && current === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && current === last) {
        event.preventDefault();
        first.focus();
      }
    };
    // Bubble at document: let the focused widget handle Escape first, but
    // consume it before older window-level modal listeners can close parents.
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      const wasTop = stack[stack.length - 1] === entry;
      const index = stack.indexOf(entry);
      if (index >= 0) stack.splice(index, 1);
      if (!wasTop) return;
      const parent = stack[stack.length - 1]?.panel;
      if (previous && visible(previous) && !panel.contains(previous) && (!parent || parent.contains(previous))) {
        previous.focus({ preventScroll: true });
      } else if (parent && visible(parent)) {
        parent.focus({ preventScroll: true });
      }
    };
  }, [active, panelRef]);
}
