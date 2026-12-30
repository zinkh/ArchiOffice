import { describe, expect, it } from 'vitest';
import { facturationParPhase } from '../facturationPhases';
import { repartirParPhase } from '../repartitionPhases';

const { phases } = repartirParPhase(10000, [
  { id: 'esquisse', name: 'Esquisse', pct: 20 }, { id: 'pro', name: 'PRO', pct: 80 },
]);
const facture = (over: Record<string, any> = {}): any => ({
  id: 'f1', status: 'Sent', amount: 1200, issue_date: '2026-12-01', invoice_type: 'acompte',
  phases: [{ phase_id: 'esquisse', montant_phase: 1200 }], ...over,
});
const note = (over: Record<string, any> = {}): any => ({
  status: 'Brouillon', invoice_id: 'f1', montant_ht: 1200, phases: [{ phase_id: 'esquisse', montant_phase: 1200 }],
  cotraitants_facturation: [{ montant_ht: 800, phases: [{ phase_id: 'esquisse', montant_phase: 800 }] }], ...over,
});

describe('facturationParPhase', () => {
  it('compte la facture de l’agence et la part des cotraitants, sans doubler l’agence', () => {
    const r = facturationParPhase(phases, [facture()], [note()]);
    expect(r.parPhase).toEqual({ esquisse: { facture: 2000, reste: 0 }, pro: { facture: 0, reste: 8000 } });
    expect(r).toMatchObject({ facture: 2000, reste: 8000, sansPhase: 0, enPreparation: 0 });
  });

  it.each(['Draft', 'Cancelled'])('laisse en préparation une note dont la facture est %s', status => {
    const r = facturationParPhase(phases, [facture({ status })], [note()]);
    expect(r).toMatchObject({ facture: 0, reste: 10000, enPreparation: 2000 });
  });

  it('distingue, sans facture, une note envoyée d’un brouillon', () => {
    expect(facturationParPhase(phases, [], [note({ invoice_id: null })])).toMatchObject({ facture: 0, enPreparation: 2000 });
    expect(facturationParPhase(phases, [], [note({ invoice_id: null, status: 'Payée' })])).toMatchObject({ facture: 2000, enPreparation: 0 });
  });

  it('ne compte à part que les sous-traitants réglés par le maître d’ouvrage', () => {
    const st = (payeur: string) => ({ montant_ht: 100, payeur, phases: [{ phase_id: 'esquisse', montant_phase: 100 }] });
    const n = note({ cotraitants_facturation: [], sous_traitants_facturation: [st('moa'), st('agence')] });
    expect(facturationParPhase(phases, [facture()], [n]).parPhase.esquisse.facture).toBe(1300);
  });

  it('déduit un avoir partiel de la phase de la facture corrigée', () => {
    const avoir = facture({ id: 'a1', invoice_type: 'avoir', amount: -200, phases: null, corrects_invoice_id: 'f1' });
    expect(facturationParPhase(phases, [facture(), avoir], []).parPhase.esquisse.facture).toBe(1000);
  });

  it('rapproche « projet » de « pro » et isole ce qui n’a pas de phase', () => {
    const r = facturationParPhase(phases, [
      facture({ phases: [{ phase_id: 'projet', phase_name: 'PROJET', montant_phase: 1200 }] }),
      facture({ id: 'f2', amount: 300, invoice_type: 'standard', phases: [] }),
    ], []);
    expect(r.parPhase.pro.facture).toBe(1200);
    expect(r).toMatchObject({ sansPhase: 300, facture: 1500, reste: 8500 });
  });

  it('ignore un écart d’arrondi mais montre un dépassement', () => {
    expect(facturationParPhase(phases, [facture({ amount: 1999.99 })], []).parPhase.esquisse.reste).toBe(0);
    expect(facturationParPhase(phases, [facture({ amount: 2100 })], []).parPhase.esquisse.reste).toBe(-100);
  });
});
