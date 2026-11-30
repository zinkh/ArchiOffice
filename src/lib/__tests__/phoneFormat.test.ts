import { describe, expect, it } from 'vitest';
import { formatPhoneFr } from '../phoneFormat';

describe('formatPhoneFr', () => {
  it('groupe un numéro national par paires', () => {
    expect(formatPhoneFr('0612345678')).toBe('06 12 34 56 78');
    expect(formatPhoneFr('06.12.34.56.78')).toBe('06 12 34 56 78');
    expect(formatPhoneFr(' 03-83-00-00-00 ')).toBe('03 83 00 00 00');
  });

  it('écrit l\'indicatif français sous une seule forme', () => {
    expect(formatPhoneFr('+33612345678')).toBe('+33 6 12 34 56 78');
    expect(formatPhoneFr('0033 6 12 34 56 78')).toBe('+33 6 12 34 56 78');
    expect(formatPhoneFr('+33 (0)6 12 34 56 78')).toBe('+33 6 12 34 56 78');
  });

  it('ne touche pas un numéro étranger ou non reconnu', () => {
    expect(formatPhoneFr('+32 475 12 34 56')).toBe('+32 475 12 34 56');
    expect(formatPhoneFr('0612')).toBe('0612');
    expect(formatPhoneFr('poste  412')).toBe('poste 412');
  });

  it('vide reste vide', () => {
    expect(formatPhoneFr('')).toBe('');
    expect(formatPhoneFr(undefined)).toBe('');
  });
});
