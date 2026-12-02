import { describe, expect, it } from 'vitest';
import { formatSubmissionDeadline, formatSubmissionTime, normalizeSubmissionTime } from '../tenderDeadline';

describe('normalizeSubmissionTime', () => {
  it.each([
    ['12:00', '12:00'], ['9:5', '09:05'], ['12h00', '12:00'], ['12h', '12:00'], ['18H30', '18:30'], ['12:00:00', '12:00'], [' 07:45 ', '07:45'],
  ])('%s -> %s', (input, expected) => expect(normalizeSubmissionTime(input)).toBe(expected));

  it.each([['24:00'], ['12:60'], ['midi'], [''], [null], [undefined], [1200]])('refuse %s', input => {
    expect(normalizeSubmissionTime(input)).toBeNull();
  });
});

describe('formatSubmissionTime', () => {
  it('écrit 12h00 et reste vide sans heure valide', () => {
    expect(formatSubmissionTime('12:00')).toBe('12h00');
    expect(formatSubmissionTime(null)).toBe('');
    expect(formatSubmissionTime('n’importe quoi')).toBe('');
  });
});

describe('formatSubmissionDeadline', () => {
  it('affiche la date seule sans heure, comme avant', () => {
    expect(formatSubmissionDeadline('2027-01-12', null, 'fr-FR')).toBe('12/01/2027');
  });

  it('ajoute l’heure quand elle est connue', () => {
    expect(formatSubmissionDeadline('2027-01-12', '12:00', 'fr-FR')).toBe('12/01/2027 à 12h00');
    expect(formatSubmissionDeadline('2027-01-12', '12:00', 'en-GB', 'at')).toBe('12/01/2027 at 12h00');
  });

  it('rend un tiret sans date ou avec une date illisible', () => {
    expect(formatSubmissionDeadline('', '12:00')).toBe('—');
    expect(formatSubmissionDeadline(null, null)).toBe('—');
    expect(formatSubmissionDeadline('pas une date', null)).toBe('—');
  });
});
