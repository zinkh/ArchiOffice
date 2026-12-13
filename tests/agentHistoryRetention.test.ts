// Durée de conservation de l'historique des agents : seules les discussions ARCHIVÉES plus
// anciennes que la durée du cabinet sont supprimées (messages compris), jamais la conversation
// en cours, jamais un cabinet sans durée réglée, jamais un autre cabinet.
import request from 'supertest';
import type { Express } from 'express';
import { beforeAll, describe, expect, it } from 'vitest';
import { FakeSupabaseAdmin } from './fakeSupabaseAdmin';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';
import { parseRetentionDays, purgeAllTenants, purgeExpiredConversations } from '../server/agentHistoryRetention';

const NOW = new Date('2026-12-12T12:00:00Z');
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();

function seed() {
  const db = new FakeSupabaseAdmin();
  db.seed('settings', [
    { tenant_id: 't1', agent_history_retention_days: 90 },
    { tenant_id: 't2', agent_history_retention_days: null },
  ]);
  db.seed('agent_conversations', [
    { id: 'vieille', tenant_id: 't1', archived_at: daysAgo(120) },
    { id: 'recente', tenant_id: 't1', archived_at: daysAgo(30) },
    { id: 'courante-ancienne', tenant_id: 't1', archived_at: null, created_at: daysAgo(400) },
    { id: 'sans-duree', tenant_id: 't2', archived_at: daysAgo(900) },
  ]);
  db.seed('agent_messages', [
    { id: 'm1', tenant_id: 't1', conversation_id: 'vieille' },
    { id: 'm2', tenant_id: 't1', conversation_id: 'vieille' },
    { id: 'm3', tenant_id: 't1', conversation_id: 'recente' },
    { id: 'm4', tenant_id: 't1', conversation_id: 'courante-ancienne' },
    { id: 'm5', tenant_id: 't2', conversation_id: 'sans-duree' },
  ]);
  return db;
}

describe('validation de la durée', () => {
  it('accepte vide (sans limite) et 7 à 3650 jours, refuse le reste', () => {
    expect(parseRetentionDays(null)).toBeNull();
    expect(parseRetentionDays('')).toBeNull();
    expect(parseRetentionDays('90')).toBe(90);
    expect(parseRetentionDays(7)).toBe(7);
    for (const bad of [0, 6, 3651, 1.5, 'abc', -30]) expect(parseRetentionDays(bad)).toBeUndefined();
  });
});

describe('purge', () => {
  it("supprime les archives expirées et leurs messages, rien d'autre", async () => {
    const db = seed();
    expect(await purgeExpiredConversations(db as any, 't1', 90, NOW)).toBe(1);
    expect(db.getTable('agent_conversations').map(c => c.id).sort()).toEqual(['courante-ancienne', 'recente', 'sans-duree']);
    expect(db.getTable('agent_messages').map(m => m.id).sort()).toEqual(['m3', 'm4', 'm5']);
  });

  it('un cycle ne touche que les cabinets qui ont réglé une durée', async () => {
    const db = seed();
    expect(await purgeAllTenants(db as any, NOW)).toBe(1);
    expect(db.getTable('agent_conversations').some(c => c.id === 'sans-duree')).toBe(true);
    expect(await purgeAllTenants(db as any, NOW)).toBe(0); // rejouer ne supprime rien de plus
  });

  it('refuse une durée hors bornes sans rien supprimer', async () => {
    const db = seed();
    await expect(purgeExpiredConversations(db as any, 't1', 0, NOW)).rejects.toThrow();
    expect(db.getTable('agent_conversations')).toHaveLength(4);
  });

  it("ne supprime pas la discussion si ses messages n'ont pas pu l'être", async () => {
    const db = seed();
    db.breakTable('agent_messages');
    await expect(purgeExpiredConversations(db as any, 't1', 90, NOW)).rejects.toBeTruthy();
    expect(db.getTable('agent_conversations').some(c => c.id === 'vieille')).toBe(true);
  });
});

describe('réglage /api/settings', () => {
  let app: Express;
  beforeAll(async () => { app = await getTestApp(); });

  it('un administrateur règle, lit et retire la durée ; une valeur hors bornes est refusée', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    expect((await request(app).put('/api/settings').set(authHeader(token)).send({ agentHistoryRetentionDays: 90 })).status).toBe(200);
    expect((await request(app).get('/api/settings').set(authHeader(token))).body.agentHistoryRetentionDays).toBe(90);
    expect((await request(app).put('/api/settings').set(authHeader(token)).send({ agentHistoryRetentionDays: 3 })).status).toBe(400);
    expect((await request(app).put('/api/settings').set(authHeader(token)).send({ agentHistoryRetentionDays: 99999 })).status).toBe(400);
    expect(fakeSupabaseAdmin.getTable('settings').find(s => s.tenant_id === tenantId)?.agent_history_retention_days).toBe(90);
    expect((await request(app).put('/api/settings').set(authHeader(token)).send({ agentHistoryRetentionDays: '' })).status).toBe(200);
    expect(fakeSupabaseAdmin.getTable('settings').find(s => s.tenant_id === tenantId)?.agent_history_retention_days ?? null).toBeNull();
  });

  it("un membre non administrateur ne peut pas le régler", async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'user');
    const res = await request(app).put('/api/settings').set(authHeader(token)).send({ agentHistoryRetentionDays: 30 });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(fakeSupabaseAdmin.getTable('settings').find(s => s.tenant_id === tenantId)?.agent_history_retention_days ?? null).toBeNull();
  });
});
