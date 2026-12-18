import { expect, it } from 'vitest';
import { deadlineParts, formatDeadline } from '../src/lib/tenderDeadline';

it('keeps missing deadlines and dates without a time distinct from midnight', () => {
  expect(deadlineParts(null)).toEqual({ date: '', time: '' });
  expect(formatDeadline('2027-01-03')).toBe('03/01/2027');
  expect(formatDeadline('2027-01-03T00:00')).toBe('03/01/2027 · 00:00');
});

it('preserves the entered date and minutes when reopening a tender', () => {
  expect(deadlineParts('2027-06-02T09:05')).toEqual({ date: '2027-06-02', time: '09:05' });
  expect(formatDeadline('2027-06-02T09:05')).toBe('02/06/2027 · 09:05');
});
