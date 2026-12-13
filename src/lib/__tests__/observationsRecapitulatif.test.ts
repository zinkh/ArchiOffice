import { describe, expect, it } from 'vitest';
import { exportObservationsRecapitulatif } from '../observationsExport';
import type { Observation } from '../../types';

const obs = (p: Partial<Observation>) => ({ id: 'o', project_id: 'p', texte: '', statut: 'À faire', ...p }) as Observation;

describe('exportObservationsRecapitulatif', () => {
  it('produit un PDF multi-lots sans photos, sans toucher au réseau', async () => {
    const pdf = await exportObservationsRecapitulatif([
      { label: '01 — VRD', items: [obs({ id: 'a', number: 1, texte: 'Reprendre le tampon', created_report_number: 2, created_report_date: '2026-10-07', resolved_report_number: 5, resolved_report_date: '2026-11-25', statut: 'Levée' })] },
      { label: '02 — Gros œuvre', items: [obs({ id: 'b', number: 2, texte: 'Fissure en façade', statut: 'En cours', photos: ['inconnu'] })] },
    ], { name: 'VIP-TC', project_code: '26001' }, {} as any);
    expect(pdf.blob.type).toBe('application/pdf');
    expect(pdf.blob.size).toBeGreaterThan(1000);
    expect(pdf.filename).toMatch(/Recapitulatif_des_observations_de_chantier.*\.pdf$/);
  });
  it('accepte une liste vide', async () => {
    const pdf = await exportObservationsRecapitulatif([], { name: 'X' }, {} as any);
    expect(pdf.blob.size).toBeGreaterThan(500);
  });
});
