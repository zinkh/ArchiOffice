import { describe, expect, it } from 'vitest';
import { repartirSaisie, FICHIER_SAISIE_MANUELLE } from '../comparatifPrix';
import { totauxSaisisEntreprise } from '../quantitesOffre';
import type { OffreDocument } from '../../types/dpgf';

const offre = (id: string, fichierNom: string, extra: Partial<OffreDocument> = {}): OffreDocument => ({
  id, entrepriseId: 'e1', entrepriseNom: 'ENTREPRISE', dateReception: '2026-11-27', fichierNom,
  importedAt: '2026-11-27T10:00:00Z', documentVersion: '1', prix: {}, anomalies: [], statut: 'validee', ...extra,
});

describe('totaux saisis par l\'entreprise', () => {
  it('range le total dans l\'offre qui porte le prix de l\'article', () => {
    const offres = [offre('o1', 'devis.pdf', { prix: { a1: 10 } })];
    const maj = repartirSaisie(offres, 'e1', 'lot', ['a1'], { a1: 10 }, [], undefined, undefined, { a1: 105.5 });
    expect(maj).toHaveLength(1);
    expect(maj[0]).toMatchObject({ id: 'o1', totauxSaisis: { a1: 105.5 } });
  });

  it('crée l\'offre « Saisie manuelle » quand aucun prix n\'existe encore', () => {
    const maj = repartirSaisie([], 'e1', 'lot', ['a1'], { a1: 10 }, [], undefined, undefined, { a1: 99 });
    expect(maj).toEqual([expect.objectContaining({ id: null, totauxSaisis: { a1: 99 } })]);
    expect(FICHIER_SAISIE_MANUELLE).toBe('Saisie manuelle');
  });

  it('retire un total effacé et ne touche à rien quand le paramètre est omis', () => {
    const offres = [offre('o1', 'devis.pdf', { prix: { a1: 10 }, totauxSaisis: { a1: 50 } })];
    expect(repartirSaisie(offres, 'e1', 'lot', ['a1'], { a1: 10 }, [], undefined, undefined, { a1: undefined }))
      .toEqual([expect.objectContaining({ id: 'o1', totauxSaisis: {} })]);
    expect(repartirSaisie(offres, 'e1', 'lot', ['a1'], { a1: 10 }, [])).toEqual([]);
  });

  it('lit les totaux, l\'offre la plus récente l\'emportant', () => {
    const offres = [
      offre('o1', 'a.pdf', { totauxSaisis: { a1: 1, a2: 2 } }),
      offre('o2', 'b.pdf', { importedAt: '2026-11-28T10:00:00Z', totauxSaisis: { a1: 3 } }),
    ];
    expect(totauxSaisisEntreprise(offres, 'e1')).toEqual({ a1: 3, a2: 2 });
    expect(totauxSaisisEntreprise(offres, 'autre')).toEqual({});
  });
});
