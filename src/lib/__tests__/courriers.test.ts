import { describe, expect, it } from 'vitest';
import {
  FILTRES_COURRIER, arEnRetard, dateRappelAr, etatCourrier, filtrerCourriers, lienSuiviLaPoste, referenceCourrier, reponseEnRetard, syntheseCourriers,
} from '../courriers';
import type { Courrier } from '../../types';

const c = (over: Partial<Courrier> = {}): Courrier => ({
  id: 'c', sens: 'sortant', annee: 2026, numero: 31, date_courrier: '2026-12-18', objet: 'Mise en demeure', statut: 'a_traiter', mode_envoi: 'recommande_ar', ...over,
});

describe('registre du courrier', () => {
  it('forme la référence', () => {
    expect(referenceCourrier(c())).toBe('S-2026-031');
    expect(referenceCourrier(c({ sens: 'entrant', numero: 1204 }))).toBe('E-2026-1204');
  });

  it("déduit l'état du suivi postal", () => {
    expect(etatCourrier(c())).toBe('a_deposer');
    expect(etatCourrier(c({ date_depot: '2026-12-18' }))).toBe('attente_ar');
    expect(etatCourrier(c({ date_depot: '2026-12-18', issue: 'distribue' }))).toBe('attente_ar');
    expect(etatCourrier(c({ date_depot: '2026-12-18', date_ar: '2026-12-21' }))).toBe('ar_recu');
    expect(etatCourrier(c({ issue: 'non_reclame', date_ar: '2026-12-21' }))).toBe('non_reclame');
    expect(etatCourrier(c({ mode_envoi: 'main_propre' }))).toBe('attente_decharge');
    expect(etatCourrier(c({ sens: 'entrant', reponse_avant: '2027-01-15' }))).toBe('reponse_attendue');
    expect(etatCourrier(c({ sens: 'entrant', reponse_avant: '2027-01-15', statut: 'traite' }))).toBe('traite');
  });

  it('calcule les échéances, changement d\'année compris', () => {
    const depose = c({ date_depot: '2026-12-18' });
    expect(dateRappelAr(depose)).toBe('2027-01-02');
    expect(arEnRetard(depose, '2027-01-01')).toBe(false);
    expect(arEnRetard(depose, '2027-01-02')).toBe(true);
    expect(reponseEnRetard(c({ reponse_avant: '2026-12-20' }), '2026-12-20')).toBe(false);
    expect(reponseEnRetard(c({ reponse_avant: '2026-12-20' }), '2026-12-21')).toBe(true);
  });

  it('filtre par vue, sans accents, et retrouve un numéro de recommandé sans espaces', () => {
    const liste = [c({ id: 'a', numero_suivi: '1A 234 567 8901 2' }), c({ id: 'b', sens: 'entrant', mode_envoi: 'simple', objet: 'Pièces à compléter' })];
    const ids = (over: object) => filtrerCourriers(liste, { ...FILTRES_COURRIER, ...over }).map(x => x.id);
    expect(ids({ vue: 'recommandes' })).toEqual(['a']);
    expect(ids({ vue: 'entrant' })).toEqual(['b']);
    expect(ids({ recherche: 'pieces a' })).toEqual(['b']);
    expect(ids({ recherche: '1a2345678' })).toEqual(['a']);
    expect(ids({ etat: 'a_deposer' })).toEqual(['a']);
  });

  it('résume ce qui est à surveiller', () => {
    expect(syntheseCourriers([
      c({ date_depot: '2026-12-01' }), c({ date_depot: '2026-12-18' }), c({ issue: 'refuse' }), c({ issue: 'refuse', statut: 'traite' }),
      c({ sens: 'entrant', mode_envoi: 'simple', reponse_avant: '2026-12-10' }),
    ], '2026-12-23')).toEqual({ arAttendus: 2, arEnRetard: 1, retournes: 1, reponses: 1, reponsesEnRetard: 1 });
  });

  it("n'ouvre le suivi La Poste que pour un numéro plausible", () => {
    expect(lienSuiviLaPoste('1a 234 567 8901 2')).toBe('https://www.laposte.fr/outils/suivre-vos-envois?code=1A23456789012');
    expect(lienSuiviLaPoste('?x=1')).toBeNull();
    expect(lienSuiviLaPoste('')).toBeNull();
  });
});
