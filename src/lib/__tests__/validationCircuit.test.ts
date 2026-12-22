// Moteur des circuits de validation : contrôle du graphe et rejeu des décisions.
import { describe, expect, it } from 'vitest';
import {
  calculerEtat, circuitParDefaut, enRetard, nettoyerGraphe, peutDecider, resoudreValideurs, validerGraphe,
  type ActionValidation, type GrapheCircuit,
} from '../validationCircuit';

const etape = (id: string, extra: Record<string, unknown> = {}) => ({
  id, type: 'etape' as const, position: { x: 0, y: 0 },
  data: { libelle: id, assignes: [{ type: 'personne', user_id: `u-${id}` }], regle: 'un', ...extra },
});
const fin = (id: string, issue: 'approuve' | 'rejete' = 'approuve') => ({ id, type: 'fin' as const, position: { x: 0, y: 0 }, data: { issue } });
const debut = { id: 'd', type: 'debut' as const, position: { x: 0, y: 0 }, data: {} };
const lien = (id: string, source: string, target: string, sourceHandle: string | null = 'approuve') => ({ id, source, target, sourceHandle });

const t = (n: number) => `2026-12-${String(10 + n).padStart(2, '0')}T09:00:00.000Z`;
const act = (node_id: string, decision: 'approuve' | 'rejete', n: number, user_id = `u-${node_id}`): ActionValidation =>
  ({ node_id, decision, user_id, created_at: t(n) });

/** Rédacteur, puis vérificateur et BET en parallèle, jonction sur l'approbation. */
const parallele = (): GrapheCircuit => ({
  nodes: [debut, etape('verif'), etape('bet'), etape('appro', { jonction: true }), fin('ok'), fin('ko', 'rejete')],
  edges: [
    lien('e1', 'd', 'verif', null), lien('e2', 'd', 'bet', null),
    lien('e3', 'verif', 'appro'), lien('e4', 'bet', 'appro'),
    lien('e5', 'appro', 'ok'), lien('e6', 'verif', 'ko', 'rejete'),
    lien('e7', 'bet', 'ko', 'rejete'), lien('e8', 'appro', 'verif', 'rejete'),
  ],
});

describe('validerGraphe', () => {
  it('accepte le circuit proposé une fois les valideurs désignés', () => {
    const g = circuitParDefaut();
    expect(validerGraphe(g)).toContain('L’étape « Vérification » n’a personne pour valider.');
    g.nodes.forEach(n => { if (n.type === 'etape') (n.data as any).assignes = [{ type: 'role', role: 'Architecte' }]; });
    expect(validerGraphe(g)).toEqual([]);
  });

  it('accepte des étapes en parallèle avec jonction', () => {
    expect(validerGraphe(parallele())).toEqual([]);
  });

  it('refuse un circuit sans début, sans fin approuvée ou avec une étape isolée', () => {
    expect(validerGraphe({ nodes: [etape('a'), fin('ok')], edges: [lien('x', 'a', 'ok')] })).toContain('Le circuit doit avoir exactement un début.');
    expect(validerGraphe({ nodes: [debut, etape('a'), fin('ko', 'rejete')], edges: [lien('x', 'd', 'a', null), lien('y', 'a', 'ko')] }))
      .toContain('Le circuit doit avoir au moins une fin « Approuvé ».');
    const isole = validerGraphe({ nodes: [debut, etape('a'), etape('b'), fin('ok')], edges: [lien('x', 'd', 'a', null), lien('y', 'a', 'ok'), lien('z', 'b', 'ok')] });
    expect(isole).toContain('« b » n’est pas relié au début.');
  });

  it('refuse une boucle qui ne passe par aucun rejet', () => {
    const g: GrapheCircuit = {
      nodes: [debut, etape('a'), etape('b'), fin('ok')],
      edges: [lien('1', 'd', 'a', null), lien('2', 'a', 'b'), lien('3', 'b', 'a'), lien('4', 'b', 'ok')],
    };
    expect(validerGraphe(g).some(e => e.startsWith('Une boucle ne passe par aucun rejet'))).toBe(true);
  });

  it('refuse un délai hors bornes et une jonction qui n’attend qu’une branche', () => {
    const g: GrapheCircuit = {
      nodes: [debut, etape('a', { delai_jours: 0, jonction: true }), fin('ok')],
      edges: [lien('1', 'd', 'a', null), lien('2', 'a', 'ok')],
    };
    const e = validerGraphe(g);
    expect(e.some(x => x.startsWith('Délai invalide'))).toBe(true);
  });
});

describe('calculerEtat', () => {
  it('ouvre les branches parallèles puis attend les deux avant la jonction', () => {
    const g = parallele();
    expect(calculerEtat(g, [], t(0)).actives.map(a => a.node_id).sort()).toEqual(['bet', 'verif']);
    const apresVerif = calculerEtat(g, [act('verif', 'approuve', 1)], t(0));
    expect(apresVerif.actives.map(a => a.node_id)).toEqual(['bet']);
    const apresBet = calculerEtat(g, [act('verif', 'approuve', 1), act('bet', 'approuve', 2)], t(0));
    expect(apresBet.actives).toEqual([{ node_id: 'appro', depuis: t(2), approuve_par: [] }]);
    const fini = calculerEtat(g, [act('verif', 'approuve', 1), act('bet', 'approuve', 2), act('appro', 'approuve', 3)], t(0));
    expect(fini.statut).toBe('approuve');
    expect(fini.termine_at).toBe(t(3));
  });

  it('un rejet renvoie au nœud ciblé et annule les étapes en cours', () => {
    const g = parallele();
    const e = calculerEtat(g, [act('verif', 'approuve', 1), act('bet', 'approuve', 2), act('appro', 'rejete', 3)], t(0));
    expect(e.statut).toBe('en_cours');
    expect(e.actives.map(a => a.node_id)).toEqual(['verif']);
    expect(e.rejetees).toEqual(['appro']);
  });

  it('un rejet vers une fin rejetée arrête tout, même une branche parallèle', () => {
    const e = calculerEtat(parallele(), [act('bet', 'rejete', 1)], t(0));
    expect(e.statut).toBe('rejete');
    expect(e.actives).toEqual([]);
  });

  it('sans sortie « rejete », un rejet arrête le circuit', () => {
    const g: GrapheCircuit = { nodes: [debut, etape('a'), fin('ok')], edges: [lien('1', 'd', 'a', null), lien('2', 'a', 'ok')] };
    expect(calculerEtat(g, [act('a', 'rejete', 1)], t(0)).statut).toBe('rejete');
  });

  it('règle « tous » : attend chaque valideur, un seul rejet suffit', () => {
    const g: GrapheCircuit = {
      nodes: [debut, etape('a', { regle: 'tous' }), fin('ok')],
      edges: [lien('1', 'd', 'a', null), lien('2', 'a', 'ok')],
    };
    const valideurs = { a: ['u1', 'u2'] };
    const partiel = calculerEtat(g, [act('a', 'approuve', 1, 'u1')], t(0), valideurs);
    expect(partiel.statut).toBe('en_cours');
    expect(partiel.actives[0].approuve_par).toEqual(['u1']);
    expect(peutDecider(partiel.actives[0], valideurs.a, 'tous', 'u1')).toBe(false);
    expect(peutDecider(partiel.actives[0], valideurs.a, 'tous', 'u2')).toBe(true);
    expect(peutDecider(partiel.actives[0], valideurs.a, 'tous', 'intrus')).toBe(false);
    expect(calculerEtat(g, [act('a', 'approuve', 1, 'u1'), act('a', 'approuve', 2, 'u2')], t(0), valideurs).statut).toBe('approuve');
    expect(calculerEtat(g, [act('a', 'approuve', 1, 'u1'), act('a', 'rejete', 2, 'u2')], t(0), valideurs).statut).toBe('rejete');
  });

  it('ignore une décision sur une étape qui n’est pas en cours', () => {
    const e = calculerEtat(parallele(), [act('appro', 'approuve', 1)], t(0));
    expect(e.actives.map(a => a.node_id).sort()).toEqual(['bet', 'verif']);
  });
});

describe('outils', () => {
  it('résout les valideurs par personne et par rôle, sans casse ni membre absent', () => {
    const membres = [{ user_id: 'a', role: 'Architecte' }, { user_id: 'b', role: 'architecte ' }, { user_id: 'c', role: 'Dessinateur' }];
    expect(resoudreValideurs({ libelle: 'x', regle: 'un', assignes: [{ type: 'role', role: 'ARCHITECTE' }, { type: 'personne', user_id: 'c' }, { type: 'personne', user_id: 'parti' }] }, membres).sort())
      .toEqual(['a', 'b', 'c']);
  });

  it('signale une étape en retard d’après son délai', () => {
    const etapeActive = { node_id: 'a', depuis: '2026-12-01T00:00:00.000Z', approuve_par: [] };
    const d = { libelle: 'a', assignes: [], regle: 'un' as const, delai_jours: 3 };
    expect(enRetard(etapeActive, d, new Date('2026-12-03T00:00:00.000Z'))).toBe(false);
    expect(enRetard(etapeActive, d, new Date('2026-12-05T00:00:00.000Z'))).toBe(true);
    expect(enRetard(etapeActive, { ...d, delai_jours: null }, new Date('2027-01-01'))).toBe(false);
  });

  it('nettoie un graphe venu de l’écran (champs inconnus retirés, poignées bornées)', () => {
    const g = nettoyerGraphe({ nodes: [{ id: 'a', type: 'etape', position: { x: '3', y: null }, data: { libelle: 'A', pirate: 1, assignes: [{ type: 'role', role: 'X' }] }, selected: true }], edges: [{ id: 'e', source: 'a', target: 'b', sourceHandle: 'autre', style: {} }] });
    expect(g.nodes[0]).toEqual({ id: 'a', type: 'etape', position: { x: 3, y: 0 }, data: { libelle: 'A', assignes: [{ type: 'role', role: 'X' }], regle: 'un', delai_jours: null, jonction: false } });
    expect(g.edges[0]).toEqual({ id: 'e', source: 'a', target: 'b', sourceHandle: null });
  });
});
