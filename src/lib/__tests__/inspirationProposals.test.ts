import { describe, expect, it } from 'vitest';
import { categoryKey, rankProposals, sharedNotOwned, similarImages, uniqueImages } from '../inspirationProposals';
import type { InspirationItem } from '../../types';

const item = (id: string, over: Partial<InspirationItem> = {}): InspirationItem => ({
  id, project_id: 'autre', phase: 'ESQ', category: 'architecture', created_at: '2026-01-01', ...over,
});
const ids = (items: InspirationItem[]) => items.map(i => i.id);

describe('propositions venant des autres affaires', () => {
  const project = [item('p1', { project_id: 'ici', title: 'Bardage bois ajouré', category: 'Façade', phase: 'APS' })];

  it('classe par sujet, puis phase, puis date, sans rien écarter', () => {
    const catalogue = [
      item('ancien', { created_at: '2025-01-01' }),
      item('recent', { created_at: '2026-05-01' }),
      item('phase', { phase: 'APS', created_at: '2024-01-01' }),
      item('mots', { title: 'Claustra bois', created_at: '2024-01-01' }),
      item('categorie', { category: 'façades', created_at: '2024-01-01' }),
    ];
    expect(ids(rankProposals(project, catalogue))).toEqual(['categorie', 'mots', 'phase', 'recent', 'ancien']);
  });

  it('ne repropose ni une image déjà reprise, ni deux copies de la même', () => {
    const own = [...project, item('copie', { project_id: 'ici', origin_item_id: 'x' })];
    const catalogue = [item('x'), item('x-bis', { origin_item_id: 'x' }), item('y-copie', { origin_item_id: 'y' }), item('y')];
    expect(ids(rankProposals(own, catalogue))).toEqual(['y']);
  });

  it('propose les plus récentes à une affaire vide, dans la limite demandée', () => {
    const catalogue = [item('a', { created_at: '2026-01-01' }), item('b', { created_at: '2026-02-01' }), item('c', { created_at: '2026-03-01' })];
    expect(ids(rankProposals([], catalogue, 2))).toEqual(['c', 'b']);
  });

  it('ignore la catégorie posée d’office, les noms de fichiers et les mots courants', () => {
    expect(categoryKey(item('a'))).toBeNull();
    const photo = item('a', { title: 'photo 20260412 projet.jpeg' });
    expect(similarImages(photo, [item('b', { title: 'photo 20260412 projet.jpeg' })])).toEqual([]);
  });
});

describe('images dans le même esprit', () => {
  it('exige un sujet commun et exclut la référence et ses copies', () => {
    const reference = item('r', { category: 'Circulation', phase: 'APD' });
    const candidates = [
      reference, item('copie', { origin_item_id: 'r', category: 'Circulation' }),
      item('meme-phase', { phase: 'APD' }), item('proche', { category: 'circulation' }),
    ];
    expect(ids(similarImages(reference, candidates))).toEqual(['proche']);
  });

  it('garde l’original quand sa copie arrive en premier', () => {
    expect(ids(uniqueImages([item('c', { origin_item_id: 'o' }), item('o')]))).toEqual(['o']);
  });
});

describe('références publiques des autres cabinets', () => {
  it('écarte celles déjà reprises, et les copies de nos propres images', () => {
    const own = [item('notre'), item('copie', { origin_item_id: 'publique' })];
    const shared = [item('publique'), item('leur-copie', { origin_item_id: 'notre' }), item('nouvelle')];
    expect(ids(sharedNotOwned(shared, own))).toEqual(['nouvelle']);
  });
});
