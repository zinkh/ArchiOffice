import { describe, expect, it } from 'vitest';
import {
  anchorPoint, createStudyNode, duplicateStudyNodes, removeFromStudyScene, reorderStudyNodes, sanitizeStudyScene, studyBounds,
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
