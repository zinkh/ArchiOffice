import { describe, expect, it } from 'vitest';
import { openItemTypeForPhase, touchesOpenItems } from '../openItems';

describe('pastille des affaires ouvertes selon la phase', () => {
  it('compte les tâches en études, les remarques en suivi des travaux, les réserves en réception', () => {
    for (const phase of ['ESQ', 'APS', 'APD', 'PC', 'PRO', 'DCE', 'ACT', undefined]) expect(openItemTypeForPhase(phase)).toBe('taches');
    for (const phase of ['VISA', 'DET']) expect(openItemTypeForPhase(phase)).toBe('remarques');
    expect(openItemTypeForPhase('AOR')).toBe('reserves');
  });
  it('ne relit les compteurs que pour les écritures qui les changent', () => {
    for (const url of ['/api/tasks', '/api/tasks/1', '/api/projects/p/observations', '/api/observations/1/to-reserve', '/api/reserves/1', '/api/projects/p/phase']) expect(touchesOpenItems(url)).toBe(true);
    for (const url of ['/api/projects/p', '/api/invoices/1', '/api/projects/p/phase-notes']) expect(touchesOpenItems(url)).toBe(false);
  });
});
