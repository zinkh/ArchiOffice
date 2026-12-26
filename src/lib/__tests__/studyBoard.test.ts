import { describe, expect, it } from 'vitest';
import {
  anchorPoint, createStrokeNode, createStudyNode, duplicateStudyNodes, frameMembers, orderedFrames, removeFromStudyScene, reorderStudyNodes, sanitizeStudyScene, studyBounds,
  type StudyScene,
} from '../studyBoard';

const a = createStudyNode('note', 'a', { x: 100, y: 80 });
const b = createStudyNode('text', 'b', { x: 600, y: 80 });
const scene: StudyScene = { version: 1, nodes: [a, b], edges: [{ id: 'e', source: 'a', target: 'b' }] };

describe('sanitizeStudyScene', () => {
  it('garde une scène valide', () => {
    expect(sanitizeStudyScene(scene)).toEqual(scene);
  });
  it('refuse tout l’envoi pour un élément illisible ou en double', () => {
    expect(sanitizeStudyScene({ nodes: [a, { id: 'c' }], edges: [] })).toBeNull();
    expect(sanitizeStudyScene({ nodes: [a, a], edges: [] })).toBeNull();
    expect(sanitizeStudyScene({ nodes: [{ ...a, type: 'image' }], edges: [] })).toBeNull();
    expect(sanitizeStudyScene(null)).toBeNull();
  });
  it('retire une flèche orpheline', () => {
    expect(sanitizeStudyScene({ nodes: [a], edges: scene.edges })?.edges).toEqual([]);
  });
});

describe('opérations sur la scène', () => {
  it('retire les flèches avec leurs éléments, sans rien changer si rien ne correspond', () => {
    expect(removeFromStudyScene(scene, new Set(['a'])).edges).toEqual([]);
    expect(removeFromStudyScene(scene, new Set(['z']))).toBe(scene);
  });
  it('change l’ordre d’empilement et duplique avec un décalage', () => {
    expect(reorderStudyNodes(scene, new Set(['a']), 'front').nodes.map(n => n.id)).toEqual(['b', 'a']);
    const { scene: next, created } = duplicateStudyNodes(scene, new Set(['a']), () => 'copy');
    expect(created).toEqual(['copy']);
    expect(next.nodes[2]).toMatchObject({ id: 'copy', x: a.x + 24, y: a.y + 24 });
  });
  it('calcule l’étendue et les ancrages qui se font face', () => {
    expect(studyBounds({ ...scene, nodes: [] })).toBeNull();
    expect(studyBounds(scene)).toMatchObject({ x: a.x, w: b.x + b.w - a.x });
    expect(anchorPoint(a, b)).toEqual({ x: a.x + a.w, y: a.y + a.h / 2 });
  });
});

describe('cadres et traits', () => {
  const frame = (id: string, x: number, y: number) => ({ ...createStudyNode('frame', id, { x: 0, y: 0 }), x, y });

  it('range les cadres par rangées puis de gauche à droite', () => {
    const frames = [frame('bas', 0, 900), frame('droite', 1000, 0), frame('gauche', 0, 40)];
    expect(orderedFrames({ version: 1, nodes: frames, edges: [] }).map(f => f.id)).toEqual(['gauche', 'droite', 'bas']);
  });
  it('compte dans un cadre les éléments dont le centre y est, sans les autres cadres', () => {
    const f = frame('f', 0, 0);
    const nodes = [f, frame('f2', 10, 10), a, b];
    expect(frameMembers({ version: 1, nodes, edges: [] }, { ...f, w: 300, h: 300 }).map(n => n.id)).toEqual(['a']);
  });
  it('fait d’un geste un trait valide, et ignore un simple appui', () => {
    expect(createStrokeNode('t', [{ x: 5, y: 5 }], 'm')).toBeNull();
    const stroke = createStrokeNode('t', [{ x: 10, y: 10 }, { x: 110, y: 60 }], 'm')!;
    expect(stroke).toMatchObject({ type: 'draw', x: 2, y: 2, w: 116, h: 66, points: [8, 8, 108, 58] });
    expect(sanitizeStudyScene({ nodes: [stroke], edges: [] })?.nodes[0]).toEqual(stroke);
  });
  it('plafonne les points et refuse un trait illisible', () => {
    const long = createStrokeNode('t', Array.from({ length: 5000 }, (_, i) => ({ x: i * 3, y: 0 })), 's')!;
    expect(long.points!.length).toBe(2000);
    expect(sanitizeStudyScene({ nodes: [{ ...long, points: [1, 2, 3] }], edges: [] })).toBeNull();
  });
});
