import { describe, it, expect } from 'vitest';
import {
  eventDetail, eventLabel, matchesFilter, missionContext, missionTitle, priorityLabel, shortDate,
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
