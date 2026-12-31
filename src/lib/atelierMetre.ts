// Gestes de l'atelier de métré (accrochage, mode ortho, sélection, saisie), sans React ni DOM.
// Les points sont en unités de page PDF, comme dans metreGeometrie.ts ; les tolérances aussi
// (l'écran convertit ses pixels en divisant par le zoom).
import type { Point, TypePoste } from './metreGeometrie';

/** Surface de canvas au-delà de laquelle un navigateur (iPad surtout) échoue à rendre la page. */
const PIXELS_MAX = 16_000_000;

const distance = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y);

export function accrocher(point: Point, sommets: readonly Point[], tolerance: number): Point {
  let meilleur = point;
  let ecart = tolerance;
  for (const s of sommets) {
    const d = distance(point, s);
    if (d <= ecart) { meilleur = s; ecart = d; }
  }
  return meilleur;
}

export function contraindreOrtho(depuis: Point, vers: Point): Point {
  return Math.abs(vers.x - depuis.x) >= Math.abs(vers.y - depuis.y)
    ? { x: vers.x, y: depuis.y }
    : { x: depuis.x, y: vers.y };
}

export function sansDoublons(points: readonly Point[], tolerance: number): Point[] {
  return points.filter((p, i) => i === 0 || distance(p, points[i - 1]) > tolerance);
}

export const pointsMinimum = (type: TypePoste): number => (type === 'surface' ? 3 : type === 'lineaire' ? 2 : 1);

/** Nombre positif saisi à la française ou à l'anglaise ; `null` pour tout le reste. */
export function lireSaisie(texte: string): number | null {
  const s = texte.trim().replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return n > 0 ? n : null;
}

function distanceAuSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 ? Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  return distance(p, { x: a.x + t * dx, y: a.y + t * dy });
}

function dansLeContour(p: Point, points: readonly Point[]): boolean {
  let dedans = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i, i += 1) {
    const a = points[i];
    const b = points[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) dedans = !dedans;
  }
  return dedans;
}

export function formeSousLePoint(
  formes: readonly { id: string; type: TypePoste; points: readonly Point[] }[], p: Point, tolerance: number,
): string | null {
  for (let i = formes.length - 1; i >= 0; i -= 1) {
    const { id, type, points } = formes[i];
    const touche = type === 'comptage'
      ? points.some(s => distance(p, s) <= tolerance * 2)
      : type === 'lineaire'
        ? points.slice(1).some((b, k) => distanceAuSegment(p, points[k], b) <= tolerance)
        : dansLeContour(p, points);
    if (touche) return id;
  }
  return null;
}

/** Densité de rendu du canvas : celle de l'écran, réduite pour les grands formats zoomés. */
export function ratioPixels(largeur: number, hauteur: number, zoom: number, densiteEcran: number): number {
  return Math.min(densiteEcran, Math.sqrt(PIXELS_MAX / (largeur * hauteur * zoom * zoom)));
}
