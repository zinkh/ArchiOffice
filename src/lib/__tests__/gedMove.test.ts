import { describe, expect, it } from 'vitest';
import { detachedByMove, moveBody, moveDocuments, type MovableDoc } from '../gedMove';

const doc = (over: Partial<MovableDoc> = {}): MovableDoc => ({
  id: 'd1', name: 'plan.pdf', category: 'plan', project_id: 'a', phase: 'PRO', resource_type: 'projects', ...over,
});

describe('moveBody', () => {
  it('garde les champs que la route réécrit et envoie la destination', () => {
    expect(moveBody(doc({ emetteur: 'BET', doc_type: 'Plan' }), { projectId: 'b', phase: 'ACT' }))
      .toEqual({ name: 'plan.pdf', category: 'plan', description: '', emetteur: 'BET', doc_type: 'Plan', phase: 'ACT', project_id: 'b' });
  });
  it('n’envoie pas project_id si seule la phase change : le document reste attaché à sa fiche', () => {
    expect(moveBody(doc({ resource_type: 'permits' }), { phase: 'PC' })).not.toHaveProperty('project_id');
  });
  it('garde la phase quand seule l’affaire change, y compris une phase vide', () => {
    expect(moveBody(doc(), { projectId: 'b' })?.phase).toBe('PRO');
    expect(moveBody(doc({ phase: null }), { projectId: 'b' })?.phase).toBe('');
  });
  it('rend null quand le document est déjà à destination, une phase vide valant « Général »', () => {
    expect(moveBody(doc(), { projectId: 'a', phase: 'PRO' })).toBeNull();
    expect(moveBody(doc({ phase: null }), { phase: 'Général' })).toBeNull();
  });
  it('change de dossier, ou en sort, dans la même phase', () => {
    expect(moveBody(doc(), { projectId: 'a', phase: 'PRO', folderId: 'f' })?.folder_id).toBe('f');
    expect(moveBody(doc({ folder_id: 'f' }), { projectId: 'a', phase: 'PRO', folderId: '' })?.folder_id).toBe('');
  });
});

describe('detachedByMove', () => {
  it('ne compte que les pièces d’une autre fiche qui changent d’affaire', () => {
    const permis = doc({ id: 'p', resource_type: 'permits', project_id: null });
    expect(detachedByMove([doc(), permis], { projectId: 'b' })).toEqual([permis]);
    expect(detachedByMove([permis], { phase: 'PC' })).toEqual([]);
  });
});

describe('moveDocuments', () => {
  it('continue après un échec et le signale', async () => {
    const progress: number[] = [];
    const result = await moveDocuments([doc(), doc({ id: 'd2', name: 'b.pdf' }), doc({ id: 'd3', phase: 'ACT' })], { phase: 'ACT' },
      async id => { if (id === 'd1') throw new Error('espace injoignable'); }, n => progress.push(n));
    expect(result).toEqual({ moved: ['d2'], unchanged: ['d3'], failed: [{ id: 'd1', name: 'plan.pdf', error: 'espace injoignable' }] });
    expect(progress).toEqual([1, 2, 3]);
  });
});
