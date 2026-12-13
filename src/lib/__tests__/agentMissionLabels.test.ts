import { describe, it, expect } from 'vitest';
import {
  dossierLabel, eventDetail, eventLabel, matchesFilter, missionAfterHandling, missionContext, missionNeighbours, missionTitle,
  plainAgentText, priorityLabel, shortDate,
} from '../../components/agentMissions/missionLabels';

const base = {
  instruction: 'Examiner cet échange, identifier une action justifiée et proposer une tâche à valider.',
  task_proposal: null, source_subject: null, source_sender: null, project_label: null, source_type: 'forwarded_email',
};

describe('libellés des missions d\'agents', () => {
  it('préfère la tâche proposée, puis l\'objet du mail, à la consigne générique', () => {
    expect(missionTitle({ ...base, task_proposal: { title: 'Relancer le client', description: '', priority: 'normal', due_date: null, evidence: '' } }))
      .toBe('Relancer le client');
    expect(missionTitle({ ...base, source_subject: 'Devis signé' })).toBe('Devis signé');
    expect(missionTitle(base)).toBe(base.instruction);
  });

  it('donne l\'expéditeur, l\'objet et l\'affaire en contexte', () => {
    expect(missionContext({
      ...base, source_sender: 'MH Maître', source_subject: 'Devis',
      task_proposal: { title: 'T', description: '', priority: 'normal', due_date: null, evidence: '' },
      project_label: '2607 GOGI',
    })).toBe('MH Maître · Devis · 2607 GOGI');
    expect(missionContext(base)).toBe('Mail · Sans affaire');
  });

  it('classe les statuts dans les filtres', () => {
    expect(matchesFilter('review', 'review')).toBe(true);
    expect(matchesFilter('delegated', 'progress')).toBe(true);
    expect(matchesFilter('cancelled', 'closed')).toBe(true);
    expect(matchesFilter('cancelled', 'review')).toBe(false);
  });

  it('traduit le journal et la priorité', () => {
    expect(eventLabel('created')).toBe('Mission ouverte');
    expect(eventDetail('created', 'forwarded_email')).toBe('Source : mail');
    expect(eventDetail('review', 'Validation du devis')).toBe('Validation du devis');
    expect(priorityLabel('high')).toBe('Haute');
  });

  it('abrège la date du jour', () => {
    const now = new Date('2026-12-09T10:00:00');
    expect(shortDate('2026-12-09T08:05:00', now)).toMatch(/^Aujourd'hui, 08:05$/);
    expect(shortDate('2026-12-08T08:05:00', now)).toContain('8 déc');
  });
});

describe('navigation, dossier et texte des agents', () => {
  it('donne les voisins et la mission suivante une fois celle-ci traitée', () => {
    const ids = ['a', 'b', 'c'];
    expect(missionNeighbours(ids, 'b')).toEqual({ index: 1, prev: 'a', next: 'c' });
    expect(missionNeighbours(ids, 'a')).toMatchObject({ prev: null, next: 'b' });
    expect(missionNeighbours(ids, 'zz')).toMatchObject({ index: -1, prev: null, next: null });
    expect(missionAfterHandling(ids, 'b')).toBe('c');
    expect(missionAfterHandling(ids, 'c')).toBe('b');
    expect(missionAfterHandling(['a'], 'a')).toBeNull();
  });

  it('nomme le dossier : proposition et appel d\'offres préfixés, affaire seule', () => {
    expect(dossierLabel({ project_label: null, dossier: { type: 'proposal', id: '1', label: 'PR-7 École' } })).toBe('Proposition PR-7 École');
    expect(dossierLabel({ project_label: '2412 Maison', dossier: { type: 'project', id: '2', label: '2412 Maison' } })).toBe('2412 Maison');
    expect(dossierLabel({ project_label: null, dossier: null })).toBe('Sans affaire');
  });

  it('retire le balisage Markdown de l\'analyse', () => {
    const raw = '### Synthèse\n**Demande** : renvoyer le *CCTP*\n- point `un`\n\n\n---\nFin';
    expect(plainAgentText(raw)).toBe('Synthèse\nDemande : renvoyer le CCTP\n• point un\n\nFin');
  });

  it('nomme les nouveaux événements', () => {
    expect(eventLabel('edited')).toBe('Corrigée');
    expect(eventLabel('executed')).toBe('Action exécutée');
  });
});
