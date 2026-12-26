// Calque de saisie du dessin libre, posé sur le tableau : il suit un doigt, un stylet ou la souris et rend
// les points du trait en coordonnées d'écran. Le trait devient un élément du tableau au relâché.
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

interface Point { x: number; y: number }

interface Props {
  width: number;
  /** Zoom courant du tableau, pour que l'aperçu ait l'épaisseur du trait final. */
  zoom: () => number;
  onStroke: (points: Point[]) => void;
}

export function DrawLayer({ width, zoom, onStroke }: Props) {
  const { t } = useTranslation();
  const points = useRef<Point[]>([]);
  const pointer = useRef<number | null>(null);
  const [preview, setPreview] = useState('');
  const origin = useRef<Point>({ x: 0, y: 0 });

  const add = (e: React.PointerEvent) => {
    points.current.push({ x: e.clientX, y: e.clientY });
    setPreview(points.current.map(p => `${p.x - origin.current.x},${p.y - origin.current.y}`).join(' '));
  };
  const finish = (keep: boolean) => {
    if (keep && points.current.length > 1) onStroke(points.current);
    points.current = [];
    pointer.current = null;
    setPreview('');
  };

  return (
    <svg
      className="absolute inset-0 z-10 h-full w-full cursor-crosshair touch-none"
      aria-label={t('studyboard_draw')}
      onPointerDown={e => {
        // Un seul trait à la fois : un second doigt est ignoré.
        if (pointer.current !== null || e.button !== 0) return;
        pointer.current = e.pointerId;
        const box = e.currentTarget.getBoundingClientRect();
        origin.current = { x: box.left, y: box.top };
        e.currentTarget.setPointerCapture(e.pointerId);
        add(e);
      }}
      onPointerMove={e => { if (pointer.current === e.pointerId) add(e); }}
      onPointerUp={e => { if (pointer.current === e.pointerId) finish(true); }}
      onPointerCancel={e => { if (pointer.current === e.pointerId) finish(false); }}
    >
      {preview && (
        <polyline points={preview} fill="none" stroke="var(--tblr-text)" strokeWidth={width * zoom()} strokeLinecap="round" strokeLinejoin="round" />
      )}
    </svg>
  );
}
