import { expect, it, vi } from 'vitest';
import { classify, matches, validFacets } from '../shared/tenderFacets';
import { results } from '../src/components/TenderAnalysis';
import type { Tender } from '../src/types';
vi.mock('../src/lib/api', () => ({ apiFetch: vi.fn() }));

it('classe le budget travaux et conserve les corrections', () => {
  const row = { title: 'Maîtrise d’œuvre pour la rénovation du lycée', construction_cost: 5e6, project_facets: { works: 'extension' } };
  expect(classify(row)).toMatchObject({ works: 'extension', mission: 'moe', budget: 'fiveTen' });
  expect(matches(row, { mission: 'moe', budget: 'oneFive' })).toBe(false);
  expect(validFacets({ constructor: 'test' })).toBe(false);
});

it('exclut les projets en attente du taux et les honoraires des dossiers perdus', () => {
  const rows = ['Won','Lost','Draft','Submitted'].map(status => ({ status, honoraires_retenus_montant: 500 } as Tender));
  expect(results(rows)).toEqual([4,3,1,1,1,'50 %','500 €']);
  expect(results([]).slice(-2)).toEqual(['—','—']);
});
