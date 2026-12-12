// Surveillance du volume de requêtes, de bout en bout par l'application Express
// réelle (server.ts, middleware /api) : plafond par personne, alerte journalisée,
// blocage d'une IP qui sonde des jetons invalides.
import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';

let app: Express;

beforeAll(async () => {
  // Lus à la création de l'application : plafonds bas pour tester sans milliers d'appels.
  process.env.REQUEST_WATCH_PER_MINUTE = '5';
  process.env.REQUEST_WATCH_AUTH_FAILURES = '3';
  app = await getTestApp();
});

describe('Plafond de volume par personne sur /api', () => {
  it('refuse en 429 au-delà du plafond, avec Retry-After, sans toucher les autres comptes', async () => {
    const tenantId = makeTenant();
    const gros = makeUser(tenantId, 'admin');
    const calme = makeUser(tenantId, 'admin');

    let refus: request.Response | null = null;
    for (let i = 0; i < 12 && !refus; i++) {
      const res = await request(app).get('/api/team').set(authHeader(gros.token));
      if (res.status === 429) refus = res;
    }
    expect(refus?.body.code).toBe('RATE_LIMITED_VOLUME');
    expect(Number(refus?.headers['retry-after'])).toBeGreaterThan(0);

    const autre = await request(app).get('/api/team').set(authHeader(calme.token));
    expect(autre.status).not.toBe(429);
  });

  it('journalise l\'alerte dans admin_audit_log', async () => {
    const tenantId = makeTenant();
    const u = makeUser(tenantId, 'admin');
    for (let i = 0; i < 12; i++) await request(app).get('/api/team').set(authHeader(u.token));
    // L'envoi est asynchrone (hors de la requête) : on laisse une tâche se terminer.
    await new Promise(r => setTimeout(r, 50));
    const lignes = fakeSupabaseAdmin.getTable('admin_audit_log').filter(l => l.actor_user_id === u.userId);
    expect(lignes.some(l => String(l.action).startsWith('security.minute.'))).toBe(true);
  });
});

describe('Jetons invalides répétés', () => {
  it('bloque l\'IP en 429 AUTH_RATE_LIMITED après trop de jetons refusés', async () => {
    let bloque: request.Response | null = null;
    for (let i = 0; i < 10 && !bloque; i++) {
      const res = await request(app).get('/api/team').set(authHeader(`jeton-invalide-${i}`));
      if (res.status === 429) bloque = res;
      else expect(res.status).toBe(401);
    }
    expect(bloque?.body.code).toBe('AUTH_RATE_LIMITED');
    expect(Number(bloque?.headers['retry-after'])).toBeGreaterThan(0);
  });
});
