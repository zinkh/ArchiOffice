// Apprentissage de l'importance des expéditeurs (server/mailImportance.ts) :
// verdicts, signaux tirés du sort des missions de la revue des mails, et routes
// de consultation et de remise à zéro (/api/agent-mail-review/senders).
import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import {
  normalizeSender, senderVerdict, senderHint, reviewMissionSender, recordSenderFeedback,
} from '../server/mailImportance';
import { FakeSupabaseAdmin } from './fakeSupabaseAdmin';
import { stripAgentSignature } from '../server/mailSignature';
import { missionUploadFields } from '../src/lib/missionAttachmentUpload';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';

const stat = (answered: number, dismissed: number) => ({ sender: 'a@x.fr', proposed: answered + dismissed, answered, dismissed });

describe('normalizeSender', () => {
  it('extrait l\'adresse en minuscules d\'un en-tête avec nom ou d\'une adresse seule', () => {
    expect(normalizeSender('Marie Dupont <Marie@X.fr>')).toBe('marie@x.fr');
    expect(normalizeSender(' marie@x.fr ')).toBe('marie@x.fr');
    expect(normalizeSender('futur.habitat@gmail.com')).toBe('futur.habitat@gmail.com');
  });
  it('rend null sans adresse', () => {
    expect(normalizeSender('Marie Dupont')).toBeNull();
    expect(normalizeSender(null)).toBeNull();
  });
});

describe('senderVerdict / senderHint', () => {
  it('sans historique : inconnue, aucune indication au modèle', () => {
    expect(senderVerdict(null)).toBe('inconnue');
    expect(senderHint(null)).toBeNull();
  });
  it('écarte un expéditeur annulé trois fois sans aucune réponse', () => {
    expect(senderVerdict(stat(0, 2))).toBe('faible');
    expect(senderVerdict(stat(0, 3))).toBe('ecarte');
  });
  it('une seule réponse suffit à ne jamais écarter', () => {
    expect(senderVerdict(stat(1, 6))).toBe('faible');
  });
  it('juge important un expéditeur auquel on répond', () => {
    expect(senderVerdict(stat(2, 1))).toBe('importante');
    expect(senderHint(stat(2, 1))).toContain('habituellement important');
  });
  it('signale au modèle un expéditeur souvent sans suite', () => {
    expect(senderHint(stat(1, 2))).toContain('souvent sans suite');
  });
});

describe('reviewMissionSender', () => {
  it('ne lit que les missions de la revue des mails', () => {
    const excerpt = 'Boîte du cabinet : moi@x.fr\nDe : Paul <Paul@y.fr>\nObjet : Devis';
    expect(reviewMissionSender({ source_ref: 'review:moi@x.fr:1', source_excerpt: excerpt })).toBe('paul@y.fr');
    expect(reviewMissionSender({ source_ref: 'imap:1', source_excerpt: excerpt })).toBeNull();
    expect(reviewMissionSender({ source_ref: null, source_excerpt: excerpt })).toBeNull();
  });
});

describe('recordSenderFeedback', () => {
  it('cumule les signaux sur une seule ligne par personne et expéditeur', async () => {
    const db = new FakeSupabaseAdmin();
    await recordSenderFeedback(db as any, 't1', 'u1', 'a@x.fr', 'proposed');
    await recordSenderFeedback(db as any, 't1', 'u1', 'a@x.fr', 'dismissed');
    await recordSenderFeedback(db as any, 't1', 'u2', 'a@x.fr', 'answered');
    const rows = db.getTable('mail_sender_importance');
    expect(rows).toHaveLength(2);
    expect(rows.find(r => r.user_id === 'u1')).toMatchObject({ proposed: 1, dismissed: 1, answered: 0 });
    expect(rows.find(r => r.user_id === 'u2')).toMatchObject({ answered: 1 });
  });
  it('ne fait rien sans expéditeur', async () => {
    const db = new FakeSupabaseAdmin();
    await recordSenderFeedback(db as any, 't1', 'u1', null, 'dismissed');
    expect(db.getTable('mail_sender_importance')).toHaveLength(0);
  });
});

describe('routes : sort des missions et expéditeurs appris', () => {
  let app: Express;
  beforeAll(async () => { app = await getTestApp(); });

  let seq = 0;
  function seedReviewMission(tenantId: string, userId: string, sender: string) {
    seq += 1;
    const row = {
      id: `mission-importance-${seq}`, tenant_id: tenantId, created_by: userId,
      coordinator_agent_id: 'agent-1', source_type: 'forwarded_email', source_ref: `review:moi@x.fr:${seq}`,
      source_excerpt: `Boîte du cabinet : moi@x.fr\nDe : Client <${sender}>\nObjet : Question`,
      instruction: 'Examiner', status: 'review', project_id: null, plan: {},
      task_proposal: { title: 'Répondre', description: '', priority: 'normal', due_date: null, evidence: 'preuve' },
      created_at: new Date().toISOString(),
    };
    fakeSupabaseAdmin.seed('agent_missions', [row]);
    return row;
  }

  it('annuler une mission de la revue écarte l\'expéditeur, la liste le montre et la remise à zéro l\'oublie', async () => {
    const tenant = makeTenant({ agent_missions_enabled: true });
    const { userId, token } = makeUser(tenant);
    for (let i = 0; i < 3; i += 1) {
      const mission = seedReviewMission(tenant, userId, 'promo@vendeur.fr');
      const res = await request(app).post(`/api/agent-missions/${mission.id}/cancel`).set(authHeader(token));
      expect(res.status).toBe(200);
    }

    const list = await request(app).get('/api/agent-mail-review/senders').set(authHeader(token));
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(1);
    expect(list.body[0]).toMatchObject({ sender: 'promo@vendeur.fr', dismissed: 3, answered: 0, verdict: 'ecarte' });

    // Une autre personne du cabinet ne voit ni ne remet à zéro cet historique.
    const other = makeUser(tenant);
    expect((await request(app).get('/api/agent-mail-review/senders').set(authHeader(other.token))).body).toEqual([]);
    expect((await request(app).delete(`/api/agent-mail-review/senders/${list.body[0].id}`).set(authHeader(other.token))).status).toBe(404);

    const reset = await request(app).delete(`/api/agent-mail-review/senders/${list.body[0].id}`).set(authHeader(token));
    expect(reset.status).toBe(200);
    expect((await request(app).get('/api/agent-mail-review/senders').set(authHeader(token))).body).toEqual([]);
  });

  it('une mission hors revue des mails n\'apprend rien', async () => {
    const tenant = makeTenant({ agent_missions_enabled: true });
    const { userId, token } = makeUser(tenant);
    const mission = seedReviewMission(tenant, userId, 'x@y.fr');
    fakeSupabaseAdmin.getTable('agent_missions').find(m => m.id === mission.id)!.source_ref = 'imap:42';
    await request(app).post(`/api/agent-missions/${mission.id}/cancel`).set(authHeader(token));
    expect((await request(app).get('/api/agent-mail-review/senders').set(authHeader(token))).body).toEqual([]);
  });
});

describe('stripAgentSignature', () => {
  it('retire la signature que l\'agent s\'est donnée, garde la formule de politesse', () => {
    const body = 'Bonjour,\n\nVoici les documents.\n\nCordialement,\nSophie\nCoordinateur de missions\nCabinet KSXA\n';
    expect(stripAgentSignature(body, 'Sophie')).toBe('Bonjour,\n\nVoici les documents.\n\nCordialement,');
    expect(stripAgentSignature('Merci.\nSophie, coordinatrice', 'Sophie')).toBe('Merci.');
  });
  it('ne touche pas un corps qui cite l\'agent ailleurs qu\'en signature', () => {
    const body = 'Sophie\nvous a transmis le plan.\n1\n2\n3\n4\n5\n6\nCordialement,';
    expect(stripAgentSignature(body, 'Sophie')).toBe(body);
    expect(stripAgentSignature('Bonjour', '')).toBe('Bonjour');
  });
});

describe('missionUploadFields', () => {
  it('classe un fichier dans l\'affaire, la proposition ou l\'appel d\'offres', () => {
    expect(missionUploadFields('project', 'p1')).toEqual({ project_id: 'p1', resource_type: 'projects', resource_id: 'p1' });
    expect(missionUploadFields('proposal', 'x')).toEqual({ resource_type: 'proposals', resource_id: 'x' });
    expect(missionUploadFields('tender', 'y')).toEqual({ resource_type: 'tenders', resource_id: 'y' });
  });
});
