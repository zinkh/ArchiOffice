import { describe, expect, it } from 'vitest';
import {
  arrondirCoefficient, calculerCoefficient, decalerPeriode, indexerValeurs, lireFormule, periodeApplicable,
  regularisationsAFaire, validerFormule, validerIndicesAppliques, type FormuleRevision, type ValeurIndex,
} from '../revisionPrix';

const formule: FormuleRevision = {
  type: 'revision', mois_zero: '2025-06', fixe: 0.15,
  indices: [{ code: 'BT01', poids: 0.85 }], decimales: 4, arrondi: 'proche',
};

const v = (code: string, periode: string, valeur: number, statut: 'definitif' | 'provisoire' = 'definitif'): ValeurIndex =>
  ({ code, periode, valeur, statut, source: 'insee' });

describe('revisionPrix', () => {
  it('décale les mois et lit la période d’une date', () => {
    expect(decalerPeriode('2026-01', -3)).toBe('2025-10');
    expect(decalerPeriode('2025-11', 2)).toBe('2026-01');
    expect(periodeApplicable(formule, '2026-10-31')).toBe('2026-10');
    expect(periodeApplicable({ ...formule, decalage_mois: 1 }, '2026-10-31')).toBe('2026-09');
    expect(periodeApplicable({ ...formule, type: 'actualisation' }, null, '2026-04-15')).toBe('2026-01');
  });

  it('arrondit au plus proche ou au supérieur', () => {
    expect(arrondirCoefficient(1.03214, 3, 'proche')).toBe(1.032);
    expect(arrondirCoefficient(1.03214, 3, 'superieur')).toBe(1.033);
    expect(arrondirCoefficient(1.032, 3, 'superieur')).toBe(1.032);
  });

  it('valide la formule : somme à 1, mois zéro, poids', () => {
    expect(validerFormule(formule)).toEqual([]);
    expect(validerFormule({ ...formule, fixe: 0.2 }).join(' ')).toMatch(/faire 1/);
    expect(validerFormule({ ...formule, mois_zero: '' }).join(' ')).toMatch(/mois zéro/);
    expect(lireFormule({ indices: [{ code: 'bt01', poids: '0,85' }], fixe: '0,15', mois_zero: '2025-06' })?.indices[0])
      .toMatchObject({ code: 'BT01', poids: 0.85 });
  });

  it('calcule un coefficient définitif avec le mois publié', () => {
    const serie = indexerValeurs([v('BT01', '2025-06', 135), v('BT01', '2026-10', 139.3)]);
    const r = calculerCoefficient(formule, '2026-10', serie);
    expect(r.erreurs).toEqual([]);
    // 0,15 + 0,85 × 139,3 / 135 = 1,027074...
    expect(r.coefficient).toBe(1.0271);
    expect(r.provisoire).toBe(false);
    expect(r.indices[0]).toMatchObject({ statut: 'definitif', dernier_connu: false, valeur_base: 135 });
  });

  it('prend le dernier index connu, provisoire, quand le mois n’est pas publié', () => {
    const serie = indexerValeurs([v('BT01', '2025-06', 135), v('BT01', '2026-10', 139.3)]);
    const r = calculerCoefficient(formule, '2026-12', serie);
    expect(r.provisoire).toBe(true);
    expect(r.indices[0]).toMatchObject({ periode: '2026-10', periode_demandee: '2026-12', dernier_connu: true, statut: 'provisoire' });
  });

  it('marque provisoire une valeur provisoire de l’INSEE ou saisie à la main', () => {
    const serie = indexerValeurs([v('BT01', '2025-06', 135), v('BT01', '2026-10', 139.3, 'provisoire')]);
    expect(calculerCoefficient(formule, '2026-10', serie).provisoire).toBe(true);
    const manuel = calculerCoefficient(formule, '2026-11', indexerValeurs([v('BT01', '2025-06', 135)]), { BT01: { valeur: 140 } });
    expect(manuel.indices[0]).toMatchObject({ source: 'manuel', statut: 'provisoire', valeur: 140 });
  });

  it('signale une base introuvable au lieu de calculer faux', () => {
    const r = calculerCoefficient(formule, '2026-10', indexerValeurs([v('BT01', '2026-10', 139.3)]));
    expect(r.coefficient).toBe(1);
    expect(r.erreurs[0]).toMatch(/mois zéro/);
  });

  it('actualisation sans objet sous trois mois', () => {
    const f: FormuleRevision = { ...formule, type: 'actualisation', date_debut: '2025-08-01' };
    const r = calculerCoefficient(f, periodeApplicable(f, null), indexerValeurs([v('BT01', '2025-06', 135)]));
    expect(r.sansObjet).toBe(true);
    expect(r.coefficient).toBe(1);
  });

  it('régularise une situation certifiée quand la valeur définitive paraît', () => {
    const provisoire = calculerCoefficient(formule, '2026-12', indexerValeurs([v('BT01', '2025-06', 135), v('BT01', '2026-10', 139.3)]));
    const situations = [{ id: 's1', numero_situation: 1, etat: 'Validée', revision_coeff: provisoire.coefficient, revision_indices: provisoire.indices }];
    // Avant la publication de décembre : rien à faire.
    expect(regularisationsAFaire(formule, situations, () => 10000, indexerValeurs([v('BT01', '2026-10', 139.3)]))).toEqual([]);
    const serie = indexerValeurs([v('BT01', '2025-06', 135), v('BT01', '2026-12', 141.2)]);
    const lignes = regularisationsAFaire(formule, situations, () => 10000, serie);
    expect(lignes).toHaveLength(1);
    // 0,15 + 0,85 × 141,2 / 135 = 1,0390 ; écart 0,0119 × 10 000 = 119 €.
    expect(lignes[0]).toMatchObject({ situation_id: 's1', coeff_provisoire: 1.0271, coeff_definitif: 1.039, montant_ht: 119 });
    // Déjà régularisée par une autre situation : plus proposée.
    const avecRegul = [...situations, { id: 's2', numero_situation: 2, etat: 'Brouillon', revision_regularisation: lignes }];
    expect(regularisationsAFaire(formule, avecRegul, () => 10000, serie, 's3')).toEqual([]);
  });

  it('refuse des index appliqués illisibles', () => {
    expect(validerIndicesAppliques('x').error).toBeTruthy();
    expect(validerIndicesAppliques([{ code: 'BT01', periode: '2026-10', valeur: 0, valeur_base: 1 }]).error).toBeTruthy();
    expect(validerIndicesAppliques([]).indices).toEqual([]);
  });
});
