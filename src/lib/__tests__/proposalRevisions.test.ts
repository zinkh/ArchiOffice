import { describe, expect, it } from 'vitest';
import { nextIndice, sameIndice, summarizeProposition } from '../proposalRevisions';

describe('nextIndice', () => {
  it('passe de A à B, de Z à AA et de 01 à 02', () => {
    expect(nextIndice('A')).toBe('B');
    expect(nextIndice('Z')).toBe('AA');
    expect(nextIndice('01')).toBe('02');
  });
  it('repart de A quand l\'indice est vide ou inconnu', () => {
    expect(nextIndice('')).toBe('A');
    expect(nextIndice(undefined as any)).toBe('A');
  });
});

describe('sameIndice', () => {
  it('compte un indice vide comme « A »', () => {
    expect(sameIndice('', 'A')).toBe(true);
    expect(sameIndice('A', 'B')).toBe(false);
  });
});

describe('summarizeProposition', () => {
  it('liste les champs modifiés avec avant et après', () => {
    const changes = summarizeProposition({ title: 'Maison', amount: 1000 } as any, { title: 'Maison', amount: 1300 } as any);
    expect(changes.map(c => c.label)).toContain('Honoraires nets HT');
    expect(changes.some(c => c.label === 'Intitulé')).toBe(false);
  });
});
