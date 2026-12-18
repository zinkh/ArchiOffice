// Destinataire réel d'une demande : le cabinet en copie d'un échange entre son
// client et un fournisseur ne doit pas recevoir de mission (cas METRO, 15/12/2026).
import { describe, expect, it } from 'vitest';
import { headerAddresses, mailboxRole, addresseeLines, ADDRESSEE_RULE } from '../server/mailAddressee';
import { buildReviewItems, formatMailsForModel } from '../server/agentMailReview';
import { parseMissionPlan } from '../server/agentMissions';

const BOX = 'contact@cabinet.test';

describe('headerAddresses / mailboxRole', () => {
  it('lit les adresses nommées, nues, séparées par virgules ou points-virgules', () => {
    expect(headerAddresses('"METRO Nancy" <Nancy@Metro.test>, b@x.test; C <c@x.test>'))
      .toEqual(['nancy@metro.test', 'b@x.test', 'c@x.test']);
    expect(headerAddresses('')).toEqual([]);
    expect(headerAddresses(null)).toEqual([]);
  });

  it('distingue destinataire direct, simple copie, absence et en-têtes manquants', () => {
    expect(mailboxRole(BOX, `Cabinet <${BOX.toUpperCase()}>`, '')).toBe('destinataire');
    expect(mailboxRole(BOX, 'METRO <nancy@metro.test>', `Cabinet <${BOX}>`)).toBe('copie');
    expect(mailboxRole(BOX, 'METRO <nancy@metro.test>', '')).toBe('absente');
    expect(mailboxRole(BOX, '', '')).toBe('inconnue');
    expect(mailboxRole(null, 'METRO <nancy@metro.test>', '')).toBe('inconnue');
  });

  it('signale au modèle que le cabinet est seulement en copie', () => {
    const lines = addresseeLines({ accountEmail: BOX, to: 'METRO <nancy@metro.test>', cc: BOX });
    expect(lines[0]).toBe('À : METRO <nancy@metro.test>');
    expect(lines.join('\n')).toContain('seulement EN COPIE');
  });
});

describe('revue des mails : demande adressée à un tiers', () => {
  const mails = [
    { id: 'm1', subject: 'Re: METRO Nancy - Plan technique cuisine', from: 'T. Bellery <t.bellery@client.test>', date: null, accountEmail: BOX },
    { id: 'm2', subject: 'Rendez-vous', from: 'C <c@x.test>', date: null, accountEmail: BOX },
  ];

  it('écarte une demande dont le destinataire est un tiers, garde celle adressée au cabinet', () => {
    const items = buildReviewItems([
      { n: 1, reponse_attendue: true, destinataire_demande: 'tiers', proposition: 'Veuillez trouver ci-joint le plan.' },
      { n: 2, reponse_attendue: true, destinataire_demande: 'cabinet', proposition: 'Je confirme.' },
    ], mails, 10);
    expect(items.map(i => i.id)).toEqual(['m2']);
  });

  it('montre au modèle À, Cc et la place du cabinet, avec la règle du destinataire', () => {
    const text = formatMailsForModel([{ ...mails[0], to: 'METRO <nancy@metro.test>', cc: BOX, content: 'Pouvez-vous m\'envoyer le plan ?' }]);
    expect(text).toContain('À : METRO <nancy@metro.test>');
    expect(text).toContain(`Cc : ${BOX}`);
    expect(text).toContain('seulement EN COPIE');
    expect(ADDRESSEE_RULE).toContain('TIERS');
  });
});

describe('mission : demande adressée à un tiers', () => {
  const SOURCE = 'Bonjour, pourriez-vous m\'envoyer le plan technique de la cuisine correspondant à la configuration chiffrée ?';
  const plan = (extra: Record<string, unknown>) => JSON.stringify({
    actionable: true, summary: 'Le client demande le plan technique à METRO.',
    task: { title: 'Transmettre le plan technique', description: '', priority: 'normal', due_date: null,
      evidence: 'pourriez-vous m\'envoyer le plan technique de la cuisine' },
    ...extra,
  });

  it('ne crée aucune tâche quand la demande ne revient pas au cabinet', () => {
    const parsed = parseMissionPlan(plan({ demande_au_cabinet: false }), SOURCE, []);
    expect(parsed.actionable).toBe(false);
    expect(parsed.task).toBeNull();
    expect(parsed.summary).toContain('METRO');
  });

  it('garde la tâche quand la demande revient au cabinet ou que le champ est absent', () => {
    expect(parseMissionPlan(plan({ demande_au_cabinet: true }), SOURCE, []).actionable).toBe(true);
    expect(parseMissionPlan(plan({}), SOURCE, []).actionable).toBe(true);
  });
});
