import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { columnCountFor, distributeMasonry, gutterFor } from '../../lib/inspirationMasonry';
import { getImageRatio, rememberImageRatio } from '../../lib/inspirationRatios';
import type { InspirationItem } from '../../types';
import { InspirationPin, type PinActions } from './InspirationPin';

const FALLBACK_WIDTH = 1024;

/** Grille en maçonnerie : chaque image garde ses proportions, le nombre de colonnes suit la largeur. */
export function InspirationMasonry({ items, actions }: { items: InspirationItem[]; actions: PinActions }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(FALLBACK_WIDTH);
  const [, redraw] = useState(0);

  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => { if (el.clientWidth) setWidth(el.clientWidth); };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const columnCount = columnCountFor(width);
  // Répartition refaite quand la liste ou le nombre de colonnes change, pas à chaque image mesurée :
  // sinon les références sauteraient d'une colonne à l'autre pendant le chargement.
  const order = items.map(item => item.id).join('|');
  const columnIds = useMemo(
    () => distributeMasonry(items, columnCount, item => getImageRatio(item.id)).map(column => column.map(item => item.id)),
    // `order` résume `items` : modifier un titre ne doit pas rebattre la grille.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [order, columnCount],
  );
  const byId = useMemo(() => new Map(items.map(item => [item.id, item])), [items]);

  const onMeasure = useCallback((item: InspirationItem, imageWidth: number, imageHeight: number) => {
    if (rememberImageRatio(item.id, imageWidth, imageHeight)) redraw(n => n + 1);
  }, []);

  const gap = gutterFor(width);
  return (
    <div ref={containerRef} className="flex items-start" style={{ gap }}>
      {columnIds.map((ids, index) => (
        <div key={index} className="flex min-w-0 flex-1 flex-col" style={{ gap }}>
          {ids.map(id => {
            const item = byId.get(id);
            return item && (
              <InspirationPin
                key={id}
                item={item}
                ratio={getImageRatio(id)}
                lastColumn={index === columnIds.length - 1}
                actions={actions}
                onMeasure={onMeasure}
              />
            );
          })}
        </div>
      ))}
    </div>
  );
}
