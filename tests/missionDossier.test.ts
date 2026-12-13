import { describe, expect, it } from 'vitest';
import {
  type DossierCandidate, type DossierDocument, type MissionTeam,
  formatTeamForAgent, parseAssignee, parseDossierAndAction, scoreDossier,
} from '../server/missionDossier';

const candidates: DossierCandidate[] = [
  { type: 'project', id: 'p1', label: '2412 Maison Martin', score: 10 },
  { type: 'proposal', id: 'pr1', label: 'PR-7 Extension école', score: 4 },
];
const documents: DossierDocument[] = [
  { id: 'd1', name: 'CCTP lot 02.pdf', version: 2, dossier_id: 'p1' },
  { id: 'd2', name: 'Plan RDC.pdf', version: 1, dossier_id: 'p1' },
  { id: 'd3', name: 'Note proposition.pdf', version: 1, dossier_id: 'pr1' },
];
const SOURCE = 'De : Jean Dupont <jean.dupont@entreprise.fr>\nObjet : 2412 Maison Martin\nPouvez-vous nous renvoyer le CCTP ?';

describe('identification du dossier', () => {
  it('donne le plus de poids au code du dossier cité dans la source', () => {
    expect(scoreDossier('Affaire 2412, maison', ['2412'], '2412 Maison Martin')).toBeGreaterThanOrEqual(10);
    expect(scoreDossier('Rien à voir', ['2412'], '2412 Maison Martin')).toBe(0);
  });

  it('ne retient qu\'un dossier proposé par le serveur', () => {
    const ok = parseDossierAndAction({ dossier: { type: 'project', id: 'p1' } }, SOURCE, candidates, documents);
    expect(ok.dossier).toEqual({ type: 'project', id: 'p1', label: '2412 Maison Martin' });
    const invented = parseDossierAndAction({ dossier: { type: 'project', id: 'autre' } }, SOURCE, candidates, documents);
    expect(invented.dossier).toBeNull();
  });
});

describe('action proposée', () => {
  it('garde un destinataire écrit dans la source et les pièces du dossier choisi', () => {
    const { action } = parseDossierAndAction({
      dossier: { type: 'project', id: 'p1' },
      action: { kind: 'reply_email', to: 'Jean.Dupont@entreprise.fr', subject: 'CCTP', body: 'Ci-joint.', document_ids: ['d1', 'd1', 'd3', 'inconnu'] },
    }, SOURCE, candidates, documents);
    expect(action).toMatchObject({ kind: 'reply_email', to: 'jean.dupont@entreprise.fr', subject: 'CCTP' });
    expect(action?.documents).toEqual([{ id: 'd1', name: 'CCTP lot 02.pdf' }]);
  });

  it('écarte une adresse absente de la source (instruction piégée ou devinée)', () => {
    const { action } = parseDossierAndAction({
      dossier: { type: 'project', id: 'p1' },
      action: { kind: 'reply_email', to: 'pirate@exemple.com', subject: 'x', body: 'y' },
    }, SOURCE, candidates, documents);
    expect(action?.to).toBeNull();
  });

  it('une action inconnue devient une simple tâche', () => {
    const { action } = parseDossierAndAction({ action: { kind: 'delete_all' } }, SOURCE, candidates, documents);
    expect(action).toEqual({ kind: 'task', to: null, subject: null, body: null, documents: [] });
  });
});

describe('équipe du cabinet', () => {
  const team: MissionTeam = {
    members: [
      { id: 'u1', name: 'Khaldoun Sektaoui', email: 'k@cabinet.fr' },
      { id: 'u2', name: 'Claire Petit', email: 'c@cabinet.fr' },
    ],
    requester: { id: 'u1', name: 'Khaldoun Sektaoui', email: 'k@cabinet.fr' },
    projectLeads: [{ name: 'Claire Petit', role: 'chef de projet' }],
  };

  it('dit au modèle qui valide, qui sont les membres et qui suit l\'affaire', () => {
    const text = formatTeamForAgent(team);
    expect(text).toContain('Khaldoun Sektaoui : ne lui propose jamais de se contacter elle-même');
    expect(text).toContain('u2 : Claire Petit');
    expect(text).toContain('Claire Petit (chef de projet)');
  });

  it('n\'attribue la tâche qu\'à un membre du cabinet', () => {
    expect(parseAssignee('u2', team)?.name).toBe('Claire Petit');
    expect(parseAssignee('inconnu', team)).toBeNull();
    expect(parseAssignee(null, team)).toBeNull();
  });
});
