import { describe, expect, it } from 'vitest';
import { openItemTypeForPhase, touchesOpenItems } from '../openItems';

const all = () => true;

describe('pastille des onglets selon la phase', () => {
  it('compte les tâches en études, les remarques en suivi des travaux, les réserves en réception', () => {
    for (const phase of ['ESQ', 'APS', 'APD', 'PC', 'PRO', 'DCE', 'ACT', undefined]) expect(openItemTypeForPhase(phase, all)).toBe('taches');
    for (const phase of ['VISA', 'DET']) expect(openItemTypeForPhase(phase, all)).toBe('remarques');
    expect(openItemTypeForPhase('AOR', all)).toBe('reserves');
  });
  it('revient aux tâches quand l’onglet de la phase est masqué', () => {
    expect(openItemTypeForPhase('AOR', tab => tab !== 'AOR')).toBe('taches');
  });
  it('ne relit le compteur que pour les écritures qui le changent', () => {
    for (const url of ['/api/tasks', '/api/tasks/1', '/api/projects/p/observations', '/api/observations/1/to-reserve', '/api/reserves/1']) expect(touchesOpenItems(url)).toBe(true);
    for (const url of ['/api/projects/p', '/api/invoices/1', '/api/projects/p/phase-history']) expect(touchesOpenItems(url)).toBe(false);
  });
});
