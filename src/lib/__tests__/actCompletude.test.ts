import { describe, it, expect } from 'vitest';
import { controlerCompletude, motifIncomplete } from '../actCompletude';
import type { Lot } from '../../types/dpgf';

const art = (id: string, numero: string, designation: string, q: number, pu: number, extra: object = {}) => ({
  id, numero, designation, unite: 'u', quantite: q, prixUnitaire: pu, prixTotal: q * pu, type: 'ouvrage' as const, ...extra,
});

// Lot 7 : quatre postes de base, une option et un poste sans quantité.
const lot7 = (): Lot => ({
  id: 'l7', numero: '07', titre: 'Menuiseries intérieures', sousTotal: 0,
  chapitres: [{
    id: 'c1', numero: '7.1', titre: 'Portes',
    lignes: [
      art('a1', '7.1.1', 'Bloc-porte 93 cm', 10, 300),
      art('a2', '7.1.2', 'Bloc-porte 83 cm', 5, 280),
      art('a3', '7.1.3', 'Imposte vitrée', 2, 150, { nature: 'option' }),
      art('a4', '7.1.4', 'Ferme-porte', 4, 90),
      art('a5', '7.1.5', 'Poste sans quantité', 0, 50),
      art('a6', '7.1.6', 'Butoir', 20, 5),
    ],
  }],
});

describe('complétude d’une offre poste par poste', () => {
  it('une offre qui chiffre tous les postes de base est complète', () => {
    const c = controlerCompletude(lot7(), { a1: 310, a2: 270, a4: 85, a6: 4 });
    expect(c.incomplete).toBe(false);
    expect(c.attendus).toBe(4);
    expect(c.couverture).toBe(1);
  });

  it('repère les postes sans prix, leur nombre et leur valeur estimée (exemple GEA)', () => {
    const c = controlerCompletude(lot7(), { a1: 310, a2: 270 });
    expect(c.incomplete).toBe(true);
    expect(c.manquants.map(m => m.id)).toEqual(['a4', 'a6']);
    expect(c.estimationManquante).toBe(4 * 90 + 20 * 5);
    expect(c.couverture).toBe(0.5);
  });

  it('« pour mémoire » et un prix à zéro valent réponse', () => {
    const c = controlerCompletude(lot7(), { a1: 0, a2: null, a4: null, a6: 0 });
    expect(c.incomplete).toBe(false);
  });

  it('ne réclame ni les options ni les postes sans quantité', () => {
    const c = controlerCompletude(lot7(), {});
    expect(c.manquants.map(m => m.id)).not.toContain('a3');
    expect(c.manquants.map(m => m.id)).not.toContain('a5');
    expect(c.aucunPrix).toBe(true);
  });

  it('un lot sans article à chiffrer n’est jamais incomplet', () => {
    const vide: Lot = { id: 'v', numero: '01', titre: 'Vide', sousTotal: 0, chapitres: [] };
    const c = controlerCompletude(vide, {});
    expect(c.incomplete).toBe(false);
    expect(c.couverture).toBe(1);
  });

  it('le motif cite les premiers postes manquants et compte les autres', () => {
    const c = controlerCompletude(lot7(), {});
    const m = motifIncomplete(c, 'lot 7', 2);
    expect(m).toContain('4 postes sur 4 sans prix');
    expect(m).toContain('7.1.1 Bloc-porte 93 cm');
    expect(m).toContain('et 2 autres');
  });
});
