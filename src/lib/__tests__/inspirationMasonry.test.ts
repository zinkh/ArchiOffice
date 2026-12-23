import { describe, expect, it } from 'vitest';
import {
  clampRatio, columnCountFor, DEFAULT_RATIO, distributeMasonry, itemTitle, matchesSearch, safeHttpUrl, sourceHost,
} from '../inspirationMasonry';
import type { InspirationItem } from '../../types';

const item = (over: Partial<InspirationItem> = {}): InspirationItem => ({ id: 'i', project_id: 'p', phase: 'ESQ', category: 'façade', ...over });

describe('grille en maçonnerie', () => {
  it('garde deux colonnes au téléphone et en ajoute avec la largeur', () => {
    expect(columnCountFor(366)).toBe(2);
    expect(columnCountFor(1392)).toBe(5);
  });

  it('range chaque référence dans la colonne la moins haute, sans en perdre', () => {
    const ratios: Record<string, number> = { a: 2, b: 0.5, c: 0.5, d: 1 };
    const columns = distributeMasonry(['a', 'b', 'c', 'd'].map(id => ({ id })), 2, i => ratios[i.id]);
    expect(columns.map(col => col.map(i => i.id))).toEqual([['a'], ['b', 'c', 'd']]);
  });

  it('borne les proportions extrêmes ou inconnues', () => {
    expect(clampRatio(undefined)).toBe(DEFAULT_RATIO);
    expect(clampRatio(Number.NaN)).toBe(DEFAULT_RATIO);
    expect(clampRatio(9)).toBe(2.2);
    expect(clampRatio(0.1)).toBe(0.4);
  });
});

describe('présentation d’une référence', () => {
  it('n’ouvre que des adresses http ou https', () => {
    expect(safeHttpUrl('https://exemple.fr/a')).toBe('https://exemple.fr/a');
    for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'exemple', '', null]) expect(safeHttpUrl(bad)).toBeNull();
    expect(sourceHost('https://www.exemple.fr/a')).toBe('exemple.fr');
  });

  it('rend lisible un titre qui n’est que l’adresse', () => {
    const url = 'https://exemple.fr/projets/ecole-du-breuil.jpg';
    expect(itemTitle(item({ title: url, source_url: url }), '?')).toBe('ecole du breuil');
    expect(itemTitle(item({ title: ' ' }), 'Sans titre')).toBe('Sans titre');
  });

  it('cherche sans accents ni casse, tous les mots exigés', () => {
    const ref = item({ title: 'Bardage bois', caption: 'Lames ajourées' });
    expect(matchesSearch(ref, 'FACADE ajouree')).toBe(true);
    expect(matchesSearch(ref, 'bardage zinc')).toBe(false);
  });
});
