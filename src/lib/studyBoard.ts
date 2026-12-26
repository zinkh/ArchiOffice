// Tableau d'étude d'une affaire (surface infinie : images, textes, notes, formes et flèches).
// Logique pure partagée entre l'écran, le serveur et l'export PDF.

export const STUDY_NODE_TYPES = ['image', 'text', 'note', 'shape', 'frame', 'draw'] as const;
export type StudyNodeType = typeof STUDY_NODE_TYPES[number];
export type StudyImageSource = 'inspiration' | 'croquis';
export type StudyShape = 'rect' | 'ellipse';
export type StudyTextSize = 's' | 'm' | 'l';
export type StudySide = 'top' | 'right' | 'bottom' | 'left';

export interface StudyNode {
  id: string;
  type: StudyNodeType;
  x: number;
  y: number;
  w: number;
  h: number;
  text?: string;
  size?: StudyTextSize;
  /** Nuance de gris d'une note ou d'une forme : 0 (blanc), 1 (gris clair), 2 (gris foncé). */
  tone?: 0 | 1 | 2;
  shape?: StudyShape;
  source?: StudyImageSource;
  refId?: string;
  /** Trait à main levée : paires x, y dans un repère de `bw` par `bh`, étiré à la taille de l'élément. */
  points?: number[];
  bw?: number;
  bh?: number;
}

export interface StudyEdge {
  id: string;
  source: string;
  target: string;
  sourceHandle?: StudySide;
  targetHandle?: StudySide;
}

export interface StudyScene {
  version: 1;
  nodes: StudyNode[];
  edges: StudyEdge[];
}

export const MAX_STUDY_NODES = 1500;
/** Valeurs (x et y confondus) d'un trait, puis de tous les traits d'un tableau. */
export const MAX_STROKE_VALUES = 2000;
export const MAX_BOARD_VALUES = 100_000;
export const MAX_STUDY_EDGES = 800;
export const MAX_STUDY_TEXT = 4000;
export const STUDY_MIN_SIDE = 24;
export const STUDY_MAX_SIDE = 6000;
const MAX_COORDINATE = 100_000;
const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const SIDES: readonly string[] = ['top', 'right', 'bottom', 'left'];

export const emptyStudyScene = (): StudyScene => ({ version: 1, nodes: [], edges: [] });

const DEFAULT_SIZES: Record<StudyNodeType, { w: number; h: number }> = {
  image: { w: 320, h: 240 },
  text: { w: 260, h: 60 },
  note: { w: 200, h: 160 },
  shape: { w: 220, h: 140 },
  // Proportions d'une feuille A4 en paysage.
  frame: { w: 891, h: 630 },
  draw: { w: 100, h: 100 },
};

export function createStudyNode(
  type: StudyNodeType, id: string, center: { x: number; y: number }, extra: Partial<StudyNode> = {},
): StudyNode {
  const { w, h } = DEFAULT_SIZES[type];
  return { id, type, w, h, x: Math.round(center.x - w / 2), y: Math.round(center.y - h / 2), ...extra };
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function coordinate(v: unknown): number | null {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  return Math.round(Math.min(MAX_COORDINATE, Math.max(-MAX_COORDINATE, v)) * 100) / 100;
}

function side(v: unknown): number | null {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  return Math.round(Math.min(STUDY_MAX_SIDE, Math.max(STUDY_MIN_SIDE, v)));
}

function readNode(raw: unknown): StudyNode | null {
  if (!isRecord(raw) || typeof raw.id !== 'string' || !ID_PATTERN.test(raw.id)) return null;
  if (!STUDY_NODE_TYPES.includes(raw.type as StudyNodeType)) return null;
  const [x, y, w, h] = [coordinate(raw.x), coordinate(raw.y), side(raw.w), side(raw.h)];
  if (x === null || y === null || w === null || h === null) return null;
  const node: StudyNode = { id: raw.id, type: raw.type as StudyNodeType, x, y, w, h };
  if (typeof raw.text === 'string') node.text = raw.text.slice(0, MAX_STUDY_TEXT);
  if (raw.size === 's' || raw.size === 'm' || raw.size === 'l') node.size = raw.size;
  if (raw.tone === 0 || raw.tone === 1 || raw.tone === 2) node.tone = raw.tone;
  if (raw.shape === 'rect' || raw.shape === 'ellipse') node.shape = raw.shape;
  if (node.type === 'draw') {
    const points = raw.points;
    const [bw, bh] = [side(raw.bw), side(raw.bh)];
    if (!Array.isArray(points) || points.length < 4 || points.length % 2 || points.length > MAX_STROKE_VALUES) return null;
    if (bw === null || bh === null || !points.every(v => typeof v === 'number' && Number.isFinite(v))) return null;
    node.points = points as number[];
    node.bw = bw;
    node.bh = bh;
  }
  if (node.type === 'image') {
    if (raw.source !== 'inspiration' && raw.source !== 'croquis') return null;
    if (typeof raw.refId !== 'string' || !raw.refId || raw.refId.length > 100) return null;
    node.source = raw.source;
    node.refId = raw.refId;
  }
  return node;
}

/**
 * Forme reconnue d'une scène. Rend `null` dès qu'un élément est illisible : on refuse l'envoi plutôt que
 * d'enregistrer une scène amputée sans le dire. Une flèche dont une extrémité n'existe plus est retirée.
 */
export function sanitizeStudyScene(raw: unknown): StudyScene | null {
  if (!isRecord(raw) || !Array.isArray(raw.nodes) || !Array.isArray(raw.edges)) return null;
  if (raw.nodes.length > MAX_STUDY_NODES || raw.edges.length > MAX_STUDY_EDGES) return null;
  const nodes: StudyNode[] = [];
  const ids = new Set<string>();
  for (const item of raw.nodes) {
    const node = readNode(item);
    if (!node || ids.has(node.id)) return null;
    ids.add(node.id);
    nodes.push(node);
  }
  if (strokeValues(nodes) > MAX_BOARD_VALUES) return null;
  const edges: StudyEdge[] = [];
  for (const item of raw.edges) {
    if (!isRecord(item) || typeof item.id !== 'string' || !ID_PATTERN.test(item.id)) return null;
    const { source, target } = item;
    if (typeof source !== 'string' || typeof target !== 'string') return null;
    if (!ids.has(source) || !ids.has(target)) continue;
    edges.push({
      id: item.id, source, target,
      ...(SIDES.includes(item.sourceHandle as string) ? { sourceHandle: item.sourceHandle as StudySide } : {}),
      ...(SIDES.includes(item.targetHandle as string) ? { targetHandle: item.targetHandle as StudySide } : {}),
    });
  }
  return { version: 1, nodes, edges };
}

export const updateStudyNode = (scene: StudyScene, id: string, patch: Partial<StudyNode>): StudyScene => ({
  ...scene, nodes: scene.nodes.map(n => (n.id === id ? { ...n, ...patch } : n)),
});

/** Retire des éléments et leurs flèches. Rend la même scène quand rien ne correspond. */
export function removeFromStudyScene(scene: StudyScene, ids: ReadonlySet<string>): StudyScene {
  const nodes = scene.nodes.filter(n => !ids.has(n.id));
  const edges = scene.edges.filter(e => !ids.has(e.id) && !ids.has(e.source) && !ids.has(e.target));
  return nodes.length === scene.nodes.length && edges.length === scene.edges.length ? scene : { ...scene, nodes, edges };
}

/** L'ordre du tableau est l'ordre d'empilement : le dernier est dessus. */
export function reorderStudyNodes(scene: StudyScene, ids: ReadonlySet<string>, to: 'front' | 'back'): StudyScene {
  const moved = scene.nodes.filter(n => ids.has(n.id));
  if (!moved.length) return scene;
  const rest = scene.nodes.filter(n => !ids.has(n.id));
  return { ...scene, nodes: to === 'front' ? [...rest, ...moved] : [...moved, ...rest] };
}

export function duplicateStudyNodes(
  scene: StudyScene, ids: ReadonlySet<string>, newId: () => string, offset = 24,
): { scene: StudyScene; created: string[] } {
  const copies = scene.nodes.filter(n => ids.has(n.id)).map(n => ({ ...n, id: newId(), x: n.x + offset, y: n.y + offset }));
  if (!copies.length) return { scene, created: [] };
  return { scene: { ...scene, nodes: [...scene.nodes, ...copies] }, created: copies.map(c => c.id) };
}

export interface StudyBounds { x: number; y: number; w: number; h: number }

export function studyBounds(scene: StudyScene): StudyBounds | null {
  if (!scene.nodes.length) return null;
  const x = Math.min(...scene.nodes.map(n => n.x));
  const y = Math.min(...scene.nodes.map(n => n.y));
  return {
    x, y,
    w: Math.max(...scene.nodes.map(n => n.x + n.w)) - x,
    h: Math.max(...scene.nodes.map(n => n.y + n.h)) - y,
  };
}

/** Point d'ancrage d'une flèche sur le côté d'un élément ; sans côté, celui qui fait face à l'autre extrémité. */
export function anchorPoint(node: StudyNode, other: StudyNode, handle?: StudySide): { x: number; y: number } {
  const cx = node.x + node.w / 2;
  const cy = node.y + node.h / 2;
  let s = handle;
  if (!s) {
    const dx = other.x + other.w / 2 - cx;
    const dy = other.y + other.h / 2 - cy;
    s = Math.abs(dx) / node.w > Math.abs(dy) / node.h ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'bottom' : 'top');
  }
  if (s === 'top') return { x: cx, y: node.y };
  if (s === 'bottom') return { x: cx, y: node.y + node.h };
  if (s === 'left') return { x: node.x, y: cy };
  return { x: node.x + node.w, y: cy };
}

export const strokeValues = (nodes: readonly StudyNode[]): number => nodes.reduce((n, node) => n + (node.points?.length ?? 0), 0);

const STROKE_PAD = 8;

/** Retire les points trop proches du précédent (le dernier est gardé), puis plafonne. */
function thinStroke(points: readonly { x: number; y: number }[], minStep: number): { x: number; y: number }[] {
  const out = points.length ? [points[0]] : [];
  for (let i = 1; i < points.length; i++) {
    const last = out[out.length - 1];
    if (i === points.length - 1 || Math.hypot(points[i].x - last.x, points[i].y - last.y) >= minStep) out.push(points[i]);
  }
  const max = MAX_STROKE_VALUES / 2;
  if (out.length <= max) return out;
  return Array.from({ length: max }, (_, i) => out[Math.round((i * (out.length - 1)) / (max - 1))]);
}

/** Élément « trait » à partir des points du tableau ; `null` pour un simple appui. */
export function createStrokeNode(
  id: string, raw: readonly { x: number; y: number }[], size: StudyTextSize, minStep = 2,
): StudyNode | null {
  const points = thinStroke(raw, minStep);
  if (points.length < 2) return null;
  const xs = points.map(p => p.x);
  const ys = points.map(p => p.y);
  const x = Math.min(...xs) - STROKE_PAD;
  const y = Math.min(...ys) - STROKE_PAD;
  const round = (v: number) => Math.round(v * 10) / 10;
  const w = Math.round(Math.min(STUDY_MAX_SIDE, Math.max(STUDY_MIN_SIDE, Math.max(...xs) - x + STROKE_PAD)));
  const h = Math.round(Math.min(STUDY_MAX_SIDE, Math.max(STUDY_MIN_SIDE, Math.max(...ys) - y + STROKE_PAD)));
  return {
    id, type: 'draw', x: round(x), y: round(y), w, h, size, bw: w, bh: h,
    points: points.flatMap(p => [round(p.x - x), round(p.y - y)]),
  };
}

export const STROKE_WIDTHS: Record<StudyTextSize, number> = { s: 2, m: 4, l: 8 };

const isInside = (node: StudyNode, frame: StudyNode): boolean => {
  const cx = node.x + node.w / 2;
  const cy = node.y + node.h / 2;
  return cx >= frame.x && cx <= frame.x + frame.w && cy >= frame.y && cy <= frame.y + frame.h;
};

/** Éléments (hors cadres) dont le centre est dans le cadre : ils le suivent et figurent sur sa planche. */
export const frameMembers = (scene: StudyScene, frame: StudyNode): StudyNode[] =>
  scene.nodes.filter(n => n.type !== 'frame' && isInside(n, frame));

/** Cadres dans l'ordre de lecture : par rangées de haut en bas, puis de gauche à droite. */
export function orderedFrames(scene: StudyScene): StudyNode[] {
  const rows: StudyNode[][] = [];
  for (const frame of scene.nodes.filter(n => n.type === 'frame').sort((a, b) => a.y - b.y)) {
    const row = rows[rows.length - 1];
    if (row && frame.y < row[0].y + row[0].h / 2) row.push(frame);
    else rows.push([frame]);
  }
  return rows.flatMap(row => row.sort((a, b) => a.x - b.x));
}
