import { describe, expect, it } from 'vitest';
import { buildCourrierRows } from '../courriersExport';
import { champsModifies, versCorps, versFormulaire } from '../../components/courrier/courrierForm';
import { FILTRES_COURRIER, filtrerCourriers } from '../courriers';
import type { Courrier } from '../../types';

const courrier = (c: Partial<Courrier>): Courrier => ({
  id: 'c1', tenant_id: 't', sens: 'sortant', annee: 2026, numero: 31, date_courrier: '2026-12-18', objet: 'Mise en demeure',
  statut: 'a_traiter', mode_envoi: 'recommande_ar', ...c,
} as Courrier);
const ctx = { projects: [{ id: 'p1', name: 'Groupe scolaire' }], today: '2027-01-02' };

describe('export du registre du courrier', () => {
  it('décrit un recommandé en attente et signale son retard', () => {
    const [r] = buildCourrierRows([courrier({ project_id: 'p1', date_depot: '2026-12-18', numero_suivi: '1A 000', correspondant_societe: 'Entreprise A', correspondant_nom: 'Martin' })], ctx);
    expect(r).toMatchObject({ numero: 'S-2026-031', sens: 'Sortant', date: '18/12/2026', correspondant: 'Entreprise A, Martin', affaire: 'Groupe scolaire', mode: 'Recommandé avec AR', etat: "En attente de l'AR, avant le 02/01/2027", alerte: true });
  });

  it("n'alerte que sur ce qui demande une action", () => {
    const rows = buildCourrierRows([
      courrier({ date_depot: '2026-12-30' }), courrier({ date_ar: '2026-12-20', issue: 'distribue' }), courrier({ issue: 'refuse', date_issue: '2026-12-21' }),
      courrier({ sens: 'entrant', mode_envoi: 'simple', reponse_avant: '2027-01-01' }), courrier({ sens: 'entrant', mode_envoi: 'simple', statut: 'traite', reponse_avant: '2027-01-01' }),
    ], ctx);
    expect(rows.map(r => [r.etat, r.alerte])).toEqual([
      ["En attente de l'AR, avant le 14/01/2027", false], ['AR reçu, le 20/12/2026', false], ['Refusé, le 21/12/2026', true],
      ['Réponse attendue, avant le 01/01/2027', true], ['Traité', false],
    ]);
  });
});

describe('période et formulaire du courrier', () => {
  it('filtre sur un mois ou une année', () => {
    const liste = [courrier({ id: 'a' }), courrier({ id: 'b', date_courrier: '2026-11-30' }), courrier({ id: 'c', date_courrier: '2025-12-01' })];
    const ids = (periode: string) => filtrerCourriers(liste, { ...FILTRES_COURRIER, periode }).map(c => c.id);
    expect(ids('2026-12')).toEqual(['a']);
    expect(ids('2026')).toEqual(['a', 'b']);
  });

  it("n'envoie que les champs modifiés, une valeur vidée devient null", () => {
    const base = versFormulaire(courrier({ numero_suivi: '1A', affranchissement: 5.1 }));
    expect(champsModifies(base, base)).toEqual({});
    expect(champsModifies({ ...base, numero_suivi: '', affranchissement: '6,25' }, base)).toEqual({ numero_suivi: null, affranchissement: 6.25 });
    expect(versCorps(base)).toMatchObject({ objet: 'Mise en demeure', affranchissement: 5.1, contact_id: null });
  });
});
