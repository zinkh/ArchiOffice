// Reprise des dépôts MCP restés dans « À classer » : plan de reprise (server/gedReprise.ts).
import { describe, expect, it } from 'vitest';
import { planifierReprise, type RepriseDoc } from '../server/gedReprise';

const projects = [
  { id: 'a', project_code: '2529 ', name: 'GEORGES NANCY' },
  { id: 'arch', project_code: '1', name: 'Ancienne', archived_at: '2026-01-01' },
];
const doc = (id: string, over: Partial<RepriseDoc> = {}): RepriseDoc => ({ id, name: `${id}.pdf`, category: 'Autre', project_id: null, resource_type: 'projects', resource_id: 'a', ...over });
const plan = (docs: RepriseDoc[], options = {}) => planifierReprise(docs, projects, options);

describe('planifierReprise', () => {
  it('distingue les documents à reprendre des autres origines', () => {
    const statuts = Object.fromEntries(plan([
      doc('ok'), doc('sans', { resource_id: null }), doc('inconnue', { resource_id: 'x' }), doc('archivee', { resource_id: 'arch' }),
      doc('classe', { project_id: 'a' }), doc('permis', { resource_type: 'permits' }),
    ]).map(l => [l.doc.id, l.statut]));
    expect(statuts).toEqual({ ok: 'a_reprendre', sans: 'sans_fiche', inconnue: 'affaire_introuvable', archivee: 'affaire_archivee' });
  });

  it('place les prioritaires en tête, phase imposée, et laisse ceux déjà classés', () => {
    const lignes = plan([doc('z'), doc('p2'), doc('p1', { project_id: 'a', phase: 'ACT' })], { prioritaires: ['p1', 'p2'], phasePrioritaires: 'ACT' });
    expect(lignes.map(l => [l.doc.id, l.statut])).toEqual([['p1', 'deja_classe'], ['p2', 'a_reprendre'], ['z', 'a_reprendre']]);
    expect(lignes[1]).toMatchObject({ target: { projectId: 'a', phase: 'ACT' }, destination: '2529 - GEORGES NANCY / ACT' });
    expect(lignes[2].target).toEqual({ projectId: 'a' });
  });

  it('lit la phase dans category seulement si elle y est exactement, et garde celle du document', () => {
    const [act, plans, garde] = plan([doc('1', { category: 'ACT' }), doc('2', { category: 'Plans ACT' }), doc('3', { phase: 'PRO', category: 'ACT' })])
      .sort((x, y) => x.doc.id.localeCompare(y.doc.id));
    expect([act.originePhase, plans.originePhase, garde.originePhase]).toEqual(['category', 'aucune', 'document']);
    expect(garde.target).toEqual({ projectId: 'a' });
    expect(garde.destination).toBe('2529 - GEORGES NANCY / PRO');
  });

  it('refuse une phase imposée inconnue', () => {
    expect(() => plan([], { phasePrioritaires: 'XYZ' })).toThrow(/inconnue/);
  });
});
