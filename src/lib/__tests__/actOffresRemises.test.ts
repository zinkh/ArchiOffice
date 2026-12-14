import { describe, it, expect } from 'vitest';
import { origineRemise, partagerParRemise, type DepotRemise, type SaisieLot } from '../actOffresRemises';

const VIDE: SaisieLot = { montant: 0, aPrixPostes: false, aNegociation: false };
const ent = (id: string, extra: Record<string, unknown> = {}) => ({ id, lots_ids: ['L1', 'L2'], ...extra });

describe('origineRemise', () => {
  it('écarte une entreprise consultée sans aucune remise ni saisie', () => {
    expect(origineRemise(ent('a'), 'L1', [], VIDE)).toBeNull();
  });

  it('retient un dépôt ArchiOffice reçu ou intégré, pour ce lot ou tous lots', () => {
    const depots: DepotRemise[] = [
      { entreprise_id: 'a', lot_id: 'L1', status: 'recu' },
      { entreprise_id: 'b', lot_id: null, status: 'integre' },
    ];
    expect(origineRemise(ent('a'), 'L1', depots, VIDE)).toBe('archioffice');
    expect(origineRemise(ent('a'), 'L2', depots, VIDE)).toBeNull();
    expect(origineRemise(ent('b'), 'L2', depots, VIDE)).toBe('archioffice');
  });

  it('ne compte pas un dépôt rejeté ou retiré', () => {
    const depots: DepotRemise[] = [
      { entreprise_id: 'a', lot_id: 'L1', status: 'rejete' },
      { entreprise_id: 'a', lot_id: 'L1', status: 'retire' },
    ];
    expect(origineRemise(ent('a'), 'L1', depots, VIDE)).toBeNull();
  });

  it('retient la case « Offre remise hors ArchiOffice » et une réception datée', () => {
    expect(origineRemise(ent('a', { offre_hors_archioffice: true }), 'L1', [], VIDE)).toBe('hors_archioffice');
    expect(origineRemise(ent('a', { offre_recue_le: '2026-12-01' }), 'L1', [], VIDE)).toBe('reception_datee');
  });

  it('ne fait jamais disparaître une entreprise dont des prix sont déjà saisis', () => {
    expect(origineRemise(ent('a'), 'L1', [], { ...VIDE, montant: 142608.2 })).toBe('saisie_existante');
    expect(origineRemise(ent('a'), 'L1', [], { ...VIDE, aPrixPostes: true })).toBe('saisie_existante');
    expect(origineRemise(ent('a'), 'L1', [], { ...VIDE, aNegociation: true })).toBe('saisie_existante');
  });

  it('ignore un lot auquel l’entreprise n’est pas consultée', () => {
    expect(origineRemise(ent('a', { offre_hors_archioffice: true }), 'L9', [], VIDE)).toBeNull();
  });
});

describe('partagerParRemise', () => {
  it('sépare les entreprises du lot en conservant leur ordre', () => {
    const entreprises = [ent('a'), ent('b', { offre_hors_archioffice: true }), ent('c'), { id: 'd', lots_ids: ['L2'] }];
    const saisie = (id: string): SaisieLot => (id === 'c' ? { ...VIDE, montant: 10 } : VIDE);
    const { avecOffre, sansOffre } = partagerParRemise(entreprises, 'L1', [], saisie);
    expect(avecOffre.map(e => e.id)).toEqual(['b', 'c']);
    expect(sansOffre.map(e => e.id)).toEqual(['a']);
  });
});
