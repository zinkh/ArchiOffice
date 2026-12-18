import { describe, it, expect } from 'vitest';
import {
  classerChangement, verifierRegularisation, estRegularisable, transitionPermise, sectionRegularisationsRao,
  type DemandeRegularisation,
} from '../actRegularisation';

describe('régularisation ou modification', () => {
  it('un poste sans prix qui est chiffré est une régularisation', () => {
    const c = classerChangement({ prix: { a1: 100 } }, { prix: { a1: 100, a2: 50, a3: null } });
    expect(c.type).toBe('regularisation');
    expect(c.postesAjoutes).toEqual(['a2', 'a3']);
    expect(verifierRegularisation('incomplete', c).ok).toBe(true);
  });

  it('modifier un prix déjà remis est une modification, refusée comme régularisation', () => {
    const c = classerChangement({ prix: { a1: 100, a2: 50 } }, { prix: { a1: 90, a2: 50, a3: 10 } });
    expect(c.type).toBe('modification');
    expect(c.prixModifies).toEqual([{ id: 'a1', avant: 100, apres: 90 }]);
    const v = verifierRegularisation('incomplete', c);
    expect(v.ok).toBe(false);
    expect(v.message).toMatch(/modification/);
  });

  it('retirer un prix ou une pièce est une modification', () => {
    expect(classerChangement({ prix: { a1: 100 } }, { prix: { a1: undefined } }).type).toBe('modification');
    expect(classerChangement({ pieces: ['kbis', 'rib'] }, { pieces: ['kbis'] }).piecesRetirees).toEqual(['rib']);
  });

  it('changer le total d’une offre saisie au total est une modification', () => {
    const c = classerChangement({ montant_base: 10000 }, { montant_base: 9000 });
    expect(c.type).toBe('modification');
    expect(c.totalModifie).toEqual({ avant: 10000, apres: 9000 });
  });

  it('une pièce ajoutée est une régularisation, un changement vide est refusé', () => {
    const c = classerChangement({ pieces: ['kbis'] }, { pieces: ['kbis', 'attestation'] });
    expect(verifierRegularisation('autre', c).ok).toBe(true);
    const vide = classerChangement({ prix: { a1: 1 } }, { prix: { a1: 1 } });
    expect(vide.vide).toBe(true);
    expect(verifierRegularisation('autre', vide).ok).toBe(false);
  });

  it('un non titulaire ou une offre hors secteur ne se régularise pas', () => {
    expect(estRegularisable('non_titulaire')).toBe(false);
    expect(estRegularisable('hors_secteur')).toBe(false);
    const c = classerChangement({}, { pieces: ['kbis'] });
    expect(verifierRegularisation('non_titulaire', c).ok).toBe(false);
  });

  it('une demande décidée ne se rouvre jamais', () => {
    expect(transitionPermise('demandee', 'recue')).toBe(true);
    expect(transitionPermise('recue', 'acceptee')).toBe(true);
    expect(transitionPermise('acceptee', 'refusee')).toBe(false);
    expect(transitionPermise('refusee', 'recue')).toBe(false);
  });
});

describe('section du RAO', () => {
  const base: DemandeRegularisation = {
    id: 'r1', lot_id: 'l7', entreprise_id: 'e1', type: 'regularisation', signalement_code: 'incomplete',
    motif: 'Postes 7.1.4 et 7.1.6 sans prix', statut: 'acceptee', demandee_le: '2026-03-02T09:00:00Z',
    delai_le: '2026-03-09T12:00:00Z', reponse_le: '2026-03-06T10:00:00Z', decision_motif: 'Postes chiffrés sans toucher au reste',
    decide_par: 'K. Sektaoui', decide_le: '2026-03-07T08:00:00Z', demande_par: 'K. Sektaoui',
  };

  it('raconte la demande, le délai, la réponse et la décision, dans l’ordre des dates', () => {
    const lignes = sectionRegularisationsRao([
      { ...base, id: 'r2', demandee_le: '2026-04-01T09:00:00Z', statut: 'demandee', reponse_le: null, delai_le: null, decide_le: null, decision_motif: null },
      base,
    ]);
    expect(lignes).toHaveLength(2);
    expect(lignes[0].detail).toContain('Régularisation demandée le 02/03/2026');
    expect(lignes[0].detail).toContain('Réponse reçue le 06/03/2026');
    expect(lignes[0].detail).toContain('Acceptée le 07/03/2026 par K. Sektaoui : Postes chiffrés');
    expect(lignes[1].detail).toContain('Aucune réponse reçue à ce jour');
  });
});
