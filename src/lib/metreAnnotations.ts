// Annotations des pages de plan : texte, flèche avec légende, cote libre, cadre. Elles n'entrent dans
// aucune quantité. Logique pure, partagée par l'écran, la route et les repérages PDF.
import type { Point } from './metreGeometrie';

export type TypeAnnotation = 'texte' | 'fleche' | 'cote' | 'cadre';

export interface Annotation {
  id: string;
  page_id: string;
  type: TypeAnnotation;
  points: Point[];
  texte: string | null;
  couleur: string;
  updated_at: string;
}

export const TYPES_ANNOTATION: readonly TypeAnnotation[] = ['texte', 'fleche', 'cote', 'cadre'];
export const TEXTE_MAX = 300;
export const COULEUR_ANNOTATION = '#111827';
/** Choix proposés à l'écran ; `nom` sert de clé de libellé (`metres_annot_couleur_*`). */
export const COULEURS_ANNOTATION = [
  { nom: 'noir', valeur: COULEUR_ANNOTATION }, { nom: 'rouge', valeur: '#dc2626' }, { nom: 'bleu', valeur: '#2563eb' },
  { nom: 'vert', valeur: '#16a34a' }, { nom: 'orange', valeur: '#ea580c' }, { nom: 'violet', valeur: '#9333ea' },
] as const;

export const pointsAnnotation = (type: TypeAnnotation): number => (type === 'texte' ? 1 : 2);

/** Texte affiché : une cote porte sa longueur, recalculée d'après le calage de la page. */
export function libelleAnnotation(a: Pick<Annotation, 'type' | 'points' | 'texte'>, metresParUnite: number | null, langue = 'fr-FR'): string {
  if (a.type !== 'cote') return a.texte ?? '';
  const [p, q] = a.points;
  const longueur = metresParUnite && q
    ? `${(Math.hypot(q.x - p.x, q.y - p.y) * metresParUnite).toLocaleString(langue, { maximumFractionDigits: 2 }).replace(/\u202f/g, '\u00a0')}\u00a0m`
    : '';
  return [longueur, a.texte].filter(Boolean).join(' ');
}

/** Traits d'une annotation, pointe de flèche et taquets de cote compris. `t` : taille de la pointe. */
export function traitsAnnotation(type: TypeAnnotation, points: readonly Point[], t: number): Point[][] {
  const [a, b] = points;
  if (!b) return [];
  if (type === 'cadre') return [[a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }, a]];
  const angle = Math.atan2(b.y - a.y, b.x - a.x);
  const vers = (p: Point, d: number, l: number): Point => ({ x: p.x + Math.cos(angle + d) * l, y: p.y + Math.sin(angle + d) * l });
  if (type === 'fleche') return [[a, b], [vers(b, Math.PI - 0.45, t), b, vers(b, Math.PI + 0.45, t)]];
  return [[a, b], ...[a, b].map(p => [vers(p, Math.PI / 2, t / 2), vers(p, -Math.PI / 2, t / 2)])];
}

/** Où écrire le texte : au point d'un texte, à la queue d'une flèche, au milieu d'une cote, au-dessus d'un cadre. */
export function ancreTexte(type: TypeAnnotation, points: readonly Point[]): Point {
  const [a, b = a] = points;
  if (type === 'cote') return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  if (type === 'cadre') return { x: (a.x + b.x) / 2, y: Math.min(a.y, b.y) };
  return a;
}

/** De combien écarter le texte de son ancre, en hauteurs de ligne (vers le bas si positif). */
export function decalageTexte(type: TypeAnnotation, points: readonly Point[]): number {
  if (type === 'texte') return 0;
  // Sous la queue d'une flèche qui monte, au-dessus d'une flèche qui descend : le trait ne barre pas la légende.
  if (type === 'fleche') return points[1] && points[1].y < points[0].y ? 1 : -1;
  return -1;
}

function distanceSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

/** La dernière annotation touchée (la plus au-dessus). Un cadre se saisit par son bord, pas par son intérieur. */
export function annotationSousLePoint(annotations: readonly Annotation[], p: Point, tolerance: number): string | null {
  for (let i = annotations.length - 1; i >= 0; i -= 1) {
    const a = annotations[i];
    const traits = traitsAnnotation(a.type, a.points, tolerance);
    const touche = traits.some(ligne => ligne.some((q, k) => k > 0 && distanceSegment(p, ligne[k - 1], q) <= tolerance));
    // Le texte : une boîte approximative autour de son ancre (sa largeur suit sa longueur).
    const ancre = ancreTexte(a.type, a.points);
    const demi = Math.max(tolerance, (a.texte?.length ?? 0) * tolerance * 0.45);
    const y = ancre.y + decalageTexte(a.type, a.points) * tolerance;
    if (touche || (a.type !== 'cadre' && Math.abs(p.x - ancre.x) <= demi && Math.abs(p.y - y) <= tolerance * 1.5)) return a.id;
  }
  return null;
}
