import { describe, expect, it } from 'vitest';
import { parsePartnerAnalysis } from '../server/tenderPartnerAnalysis';

describe('DCE partner requirements', () => {
  it.each(['totale', 'partielle', 'aucune'])('requires a matching excerpt for %s', exclusivity => {
    const input = { specialties: [], exclusivity, excerpt: 'Clause du règlement' };
    expect(parsePartnerAnalysis(input, 'Clause du\nrèglement')).toEqual(input);
    expect(parsePartnerAnalysis(input, 'Autre texte')).toEqual({
      specialties: [], exclusivity: 'indeterminee', excerpt: null,
    });
  });

  it('distinguishes silence from explicit permission', () => {
    expect(parsePartnerAnalysis({ specialties: [], exclusivity: 'aucune' }, 'DC1')?.exclusivity)
      .toBe('indeterminee');
  });
});
