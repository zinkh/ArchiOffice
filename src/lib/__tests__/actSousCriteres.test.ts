import { describe, expect, it } from 'vitest';
import {
  cleSousNote, controleSousCriteres, detailCritere, mentionBonusVisite, pointsDepuisSousCriteres,
  type CritereAvecSousCriteres,
} from '../actSousCriteres';

// Critère « organisation » (20 %) sur 5 points : 2.1 (3 points, bonus visite +1) et 2.2 (2 points).
const organisation: CritereAvecSousCriteres = {
  id: 'orga', nom: 'Organisation', poids: 20, points_max: 5,
  sous_criteres: [
    { id: 's21', nom: 'Compréhension du site', points_max: 3, bonus_visite: 1 },
    { id: 's22', nom: 'Moyens humains', points_max: 2 },
  ],
};
const notes = (a?: number, b?: number) => ({
  ...(a === undefined ? {} : { [cleSousNote('orga', 's21')]: a }),
  ...(b === undefined ? {} : { [cleSousNote('orga', 's22')]: b }),
});

describe('detailCritere', () => {
  it('additionne les sous-notes sans bonus quand l\'entreprise n\'a pas visité', () => {
    const d = detailCritere(organisation, notes(2, 1), false);
    expect(d.points).toBe(3);
    expect(d.lignes[0]).toMatchObject({ memoire: 2, bonus: 0, total: 2, plafonne: false });
  });

  it('ajoute le bonus de visite au sous-critère concerné et le distingue du mémoire', () => {
    const d = detailCritere(organisation, notes(2, 1), true);
    expect(d.lignes[0]).toMatchObject({ memoire: 2, bonus: 1, total: 3 });
    expect(d.points).toBe(4);
  });

  it('plafonne le bonus au barème du sous-critère', () => {
    const d = detailCritere(organisation, notes(3, 2), true);
    expect(d.lignes[0]).toMatchObject({ memoire: 3, bonus: 0, total: 3, plafonne: true });
    expect(d.points).toBe(5);
  });

  it('ne dépasse jamais le barème du critère, même avec une sous-note excessive', () => {
    expect(detailCritere(organisation, notes(9, 9), true).points).toBe(5);
  });

  it('ignore les valeurs négatives ou non numériques', () => {
    const d = detailCritere(organisation, { [cleSousNote('orga', 's21')]: -4, [cleSousNote('orga', 's22')]: Number.NaN }, false);
    expect(d.points).toBe(0);
  });
});

describe('pointsDepuisSousCriteres', () => {
  it('rend null sans sous-critères', () => {
    expect(pointsDepuisSousCriteres({ id: 'x', nom: 'X', poids: 10 }, {}, true)).toBeNull();
  });
  it('rend null tant qu\'aucun sous-critère n\'est noté, même avec la visite', () => {
    expect(pointsDepuisSousCriteres(organisation, notes(), true)).toBeNull();
  });
  it('rend les points dès qu\'un sous-critère est noté', () => {
    expect(pointsDepuisSousCriteres(organisation, notes(1), true)).toBe(2);
  });
});

describe('controleSousCriteres', () => {
  it('ne dit rien d\'une grille cohérente ni d\'un critère sans sous-critères', () => {
    expect(controleSousCriteres(organisation)).toEqual([]);
    expect(controleSousCriteres({ id: 'x', nom: 'X', poids: 10 })).toEqual([]);
  });
  it('signale des barèmes qui ne totalisent pas le barème du critère', () => {
    const c = { ...organisation, sous_criteres: [{ id: 'a', nom: 'A', points_max: 2 }] };
    expect(controleSousCriteres(c)[0]).toContain('totalisent 2 points');
  });
  it('signale un nom vide, un barème nul et un identifiant en double', () => {
    const c = { ...organisation, sous_criteres: [{ id: 'a', nom: ' ', points_max: 5 }, { id: 'a', nom: 'B', points_max: 0 }] };
    const e = controleSousCriteres(c).join(' ');
    expect(e).toContain('pas de nom');
    expect(e).toContain('supérieur à 0');
    expect(e).toContain('même identifiant');
  });
});

describe('mentionBonusVisite', () => {
  it('trace le bonus comme élément extérieur au mémoire', () => {
    const l = detailCritere(organisation, notes(2, 1), true).lignes[0];
    expect(mentionBonusVisite(l)).toBe('Bonus visite de site : +1 point sur « Compréhension du site », élément extérieur au mémoire technique.');
  });
  it('signale le plafonnement', () => {
    const l = detailCritere(organisation, notes(3, 2), true).lignes[0];
    expect(mentionBonusVisite(l)).toContain('plafonné au barème de 3 points');
  });
  it('ne dit rien sans bonus', () => {
    expect(mentionBonusVisite(detailCritere(organisation, notes(2, 1), false).lignes[0])).toBeNull();
  });
});
