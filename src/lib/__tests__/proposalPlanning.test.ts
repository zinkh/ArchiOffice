import { describe, it, expect, vi } from 'vitest';
import {
  ajouterPersonnalise, libelleJour, modifierPersonnalise, parsePlanning, reperePeriode, retirerPersonnalise,
  serializePlanning, withOverride, type ProposalPlanning,
} from '../proposalPlanning';
import { planifierProposition } from '../proposalExport';

// L'enregistrement automatique charge le client Supabase, qui exige l'environnement du navigateur.
vi.mock('../autoSaveDocument', () => ({ autoSaveDocument: vi.fn() }));

const base: ProposalPlanning ={ showDependencies: true, items: {}, custom: [], affichage: 'mois' };

describe('proposalPlanning', () => {
  it('rend le planning par défaut pour une valeur absente ou illisible', () => {
    expect(parsePlanning(null)).toEqual(base);
    expect(parsePlanning('{pas du json')).toEqual(base);
  });
  it('ne garde que des durées et débuts valides', () => {
    const p = parsePlanning(JSON.stringify({ showDependencies: false, items: { a: { duree: 20.4, debut: -3 }, b: { duree: 'x' } } }));
    expect(p).toEqual({ ...base, showDependencies: false, items: { a: { duree: 20 } } });
  });
  it('n’enregistre rien quand rien n’est réglé', () => {
    expect(serializePlanning(base)).toBeNull();
    expect(serializePlanning({ ...base, showDependencies: false })).not.toBeNull();
  });
  it('retire une clé remise à undefined', () => {
    const p = withOverride(base, 'aps', { duree: 20 });
    expect(withOverride(p, 'aps', { duree: undefined }).items).toEqual({});
  });
});

describe('tâches et jalons hors honoraires', () => {
  it('ajoute, modifie et retire une tâche ou un jalon', () => {
    let p = ajouterPersonnalise(base, 'tache', 'Instruction du permis', 0);
    p = ajouterPersonnalise(p, 'jalon', 'Dépôt', 20);
    expect(p.custom.map(c => c.id)).toEqual(['t1', 't2']);
    expect(p.custom[1]).toMatchObject({ type: 'jalon', duree: 0, debut: 20 });

    p = modifierPersonnalise(p, 't1', { duree: 60, debut: 25 });
    expect(p.custom[0]).toMatchObject({ duree: 60, debut: 25 });
    // Un jalon n'a jamais de durée, une tâche en a au moins une.
    expect(modifierPersonnalise(p, 't2', { duree: 10 }).custom[1].duree).toBe(0);
    expect(modifierPersonnalise(p, 't1', { duree: 0 }).custom[0].duree).toBe(1);

    p = retirerPersonnalise(p, 't1');
    expect(p.custom.map(c => c.id)).toEqual(['t2']);
    // Un identifiant retiré peut être réutilisé sans collision.
    expect(ajouterPersonnalise(p, 'tache', '', 0).custom.map(c => c.id)).toEqual(['t2', 't3']);
  });

  it('se lit et s’enregistre sans perte, et nettoie les valeurs invalides', () => {
    const p = ajouterPersonnalise(base, 'tache', 'Instruction', 10);
    expect(parsePlanning(serializePlanning(p))).toEqual(p);
    const sale = parsePlanning(JSON.stringify({ custom: [{ id: 'a', nom: 'x', type: 'jalon', debut: -2, duree: 9 }, { id: 'a' }, { nom: 'sans id' }] }));
    expect(sale.custom).toEqual([{ id: 'a', nom: 'x', type: 'jalon', debut: 0, duree: 0 }]);
  });

  it('s’ajoute au calendrier sans déplacer les missions des honoraires', () => {
    const missions = [{ id: 'esq', designation: 'Esquisse' }, { id: 'aps', designation: 'A.P.S.' }];
    const sans = planifierProposition(missions, [], base);
    const avec = planifierProposition(missions, [], ajouterPersonnalise(ajouterPersonnalise(base, 'tache', 'Instruction', 45), 'jalon', 'Décision', 90));
    expect(avec.slice(0, 2)).toEqual(sans);
    expect(avec[2]).toMatchObject({ id: 'x_t1', mission: 'Instruction', debutJours: 45, personnalise: true, jalon: false });
    expect(avec[3]).toMatchObject({ id: 'x_t2', mission: 'Décision', dureeJours: 0, debutJours: 90, jalon: true });
  });
});

describe('axe du planning', () => {
  it('affiche M1, M2... par défaut', () => {
    expect(reperePeriode(base, 0)).toBe('M1');
    expect(reperePeriode(base, 2)).toBe('M3');
    expect(libelleJour(base, 12)).toBe('J+12');
  });
  it('affiche des dates réelles à partir de la date de début', () => {
    const p: ProposalPlanning = { ...base, affichage: 'dates', dateDebut: '2026-03-01' };
    expect(libelleJour(p, 0)).toBe('01/03/2026');
    expect(libelleJour(p, 31)).toBe('01/04/2026');
    expect(reperePeriode(p, 0)).toMatch(/mars/);
  });
  it('retombe sur M1 sans date de début', () => {
    expect(reperePeriode({ ...base, affichage: 'dates' }, 0)).toBe('M1');
  });
  it('enregistre le mode et la date', () => {
    const p: ProposalPlanning = { ...base, affichage: 'dates', dateDebut: '2026-03-01' };
    expect(parsePlanning(serializePlanning(p))).toEqual(p);
    expect(parsePlanning(JSON.stringify({ affichage: 'dates', dateDebut: 'hier' })).dateDebut).toBeUndefined();
  });
});
