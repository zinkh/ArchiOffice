import { useLayoutEffect, useRef, useState } from 'react';

export type InspirationView = { kind: 'home' } | { kind: 'board'; id: string } | { kind: 'item'; id: string };

const HOME: InspirationView = { kind: 'home' };

/** Va-et-vient entre la grille, une planche et une fiche. Au retour, la référence quittée est remise à l'écran. */
export function useInspirationNavigation() {
  const rootRef = useRef<HTMLDivElement>(null);
  const [stack, setStack] = useState<InspirationView[]>([HOME]);
  const scrollTo = useRef<{ itemId: string | null } | null>(null);
  const view = stack[stack.length - 1];

  const open = (next: InspirationView) => {
    scrollTo.current = { itemId: null };
    setStack(prev => [...prev, next]);
  };
  const back = () => {
    scrollTo.current = { itemId: view.kind === 'item' ? view.id : null };
    setStack(prev => (prev.length > 1 ? prev.slice(0, -1) : prev));
  };

  useLayoutEffect(() => {
    const wanted = scrollTo.current;
    if (!wanted) return;
    scrollTo.current = null;
    const pin = wanted.itemId && rootRef.current?.querySelector(`[data-inspiration-id="${CSS.escape(wanted.itemId)}"]`);
    if (pin) pin.scrollIntoView({ block: 'center' });
    else rootRef.current?.scrollIntoView({ block: 'start' });
  }, [stack]);

  return { rootRef, view, previous: stack[stack.length - 2] ?? HOME, open, back };
}
