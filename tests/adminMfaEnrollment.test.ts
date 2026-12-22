// Double authentification obligatoire pour les administrateurs
// (server/adminMfaPolicy.ts, branché dans le middleware d'authentification de /api).
// Un administrateur sans facteur vérifié ne peut rien faire d'autre que s'inscrire.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { resetAalCache } from '../server/aalGuard';
import { adminMfaEnforced, enrollmentAllowedPath, issuesPersistentCredential } from '../server/adminMfaPolicy';
import {
  addMembership, authHeader, fakeSupabaseAdmin, getTestApp, makeTenant, makeUser, tenantHeader,
} from './testServer';

function sansFacteur() {
  (fakeSupabaseAdmin.auth as any).mfa = {
    getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: 'aal1', nextLevel: 'aal1' }, error: null }),
  };
}

function avecFacteur() {
  (fakeSupabaseAdmin.auth as any).mfa = {
    getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: 'aal1', nextLevel: 'aal2' }, error: null }),
  };
}

/**
 * Une session de cette personne au niveau demandé : un JWT dont la revendication `aal`
 * est celle voulue, enregistré auprès du double d'authentification (qui associe un jeton
 * à une personne, d'où une signature propre à chacune).
 */
function sessionOf(userId: string, aal: 'aal1' | 'aal2'): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const token = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: userId, aal })}.sig-${userId}`;
  fakeSupabaseAdmin.registerUser(token, { id: userId, email: `${userId}@example.test` });
  return token;
}

beforeEach(() => {
  resetAalCache();
  sansFacteur();
});
afterEach(() => {
  delete process.env.MFA_REQUIRED_FOR_ADMINS;
});

describe('politique : fonctions pures', () => {
  it('est active par défaut et se désactive explicitement', () => {
    expect(adminMfaEnforced({} as NodeJS.ProcessEnv)).toBe(true);
    expect(adminMfaEnforced({ MFA_REQUIRED_FOR_ADMINS: 'true' } as NodeJS.ProcessEnv)).toBe(true);
    for (const v of ['false', 'FALSE', '0', 'off', 'non']) {
      expect(adminMfaEnforced({ MFA_REQUIRED_FOR_ADMINS: v } as NodeJS.ProcessEnv)).toBe(false);
    }
  });

  it('n\'ouvre que /api/me et /api/health', () => {
    expect(enrollmentAllowedPath('/api/me')).toBe(true);
    expect(enrollmentAllowedPath('/api/health')).toBe(true);
    expect(enrollmentAllowedPath('/api/projects')).toBe(false);
    expect(enrollmentAllowedPath('/api/team')).toBe(false);
    expect(enrollmentAllowedPath('/api/measomething')).toBe(false);
  });

  it('reconnaît les routes qui créent un jeton persistant', () => {
    expect(issuesPersistentCredential('POST', '/api/mcp/authorize')).toBe(true);
    expect(issuesPersistentCredential('post', '/api/desktop/v1/devices')).toBe(true);
    expect(issuesPersistentCredential('GET', '/api/desktop/v1/devices')).toBe(false);
    expect(issuesPersistentCredential('POST', '/api/projects')).toBe(false);
  });
});

describe('middleware /api : administrateur sans second facteur', () => {
  it('refuse une route quelconque en 403 MFA_ENROLLMENT_REQUIRED', async () => {
    const app = await getTestApp();
    const tenantId = makeTenant();
    const { userId } = makeUser(tenantId, 'admin');
    const res = await request(app).get('/api/projects').set(authHeader(sessionOf(userId, 'aal1'))).set(tenantHeader(tenantId));
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('MFA_ENROLLMENT_REQUIRED');
  });

  it('laisse /api/me répondre et lui fait dire qu\'il faut s\'inscrire', async () => {
    const app = await getTestApp();
    const tenantId = makeTenant();
    const { userId } = makeUser(tenantId, 'admin');
    const res = await request(app).get('/api/me').set(authHeader(sessionOf(userId, 'aal1'))).set(tenantHeader(tenantId));
    expect(res.status).toBe(200);
    expect(res.body.mfaEnrollmentRequired).toBe(true);
    expect(res.body.system_role).toBe('admin');
  });

  it('ne gêne pas /api/health', async () => {
    const app = await getTestApp();
    const tenantId = makeTenant();
    const { userId } = makeUser(tenantId, 'admin');
    const res = await request(app).get('/api/health').set(authHeader(sessionOf(userId, 'aal1')));
    expect(res.status).toBe(200);
  });

  it('laisse passer une personne qui n\'est pas administrateur', async () => {
    const app = await getTestApp();
    const tenantId = makeTenant();
    const { userId } = makeUser(tenantId, 'user');
    const res = await request(app).get('/api/projects').set(authHeader(sessionOf(userId, 'aal1'))).set(tenantHeader(tenantId));
    expect(res.status).toBe(200);
    const me = await request(app).get('/api/me').set(authHeader(sessionOf(userId, 'aal1'))).set(tenantHeader(tenantId));
    expect(me.body.mfaEnrollmentRequired).toBe(false);
  });

  it('laisse passer un administrateur qui a validé son second facteur (session aal2)', async () => {
    const app = await getTestApp();
    avecFacteur();
    const tenantId = makeTenant();
    const { userId } = makeUser(tenantId, 'admin');
    const res = await request(app).get('/api/projects').set(authHeader(sessionOf(userId, 'aal2'))).set(tenantHeader(tenantId));
    expect(res.status).toBe(200);
    const me = await request(app).get('/api/me').set(authHeader(sessionOf(userId, 'aal2'))).set(tenantHeader(tenantId));
    expect(me.body.mfaEnrollmentRequired).toBe(false);
  });

  it('n\'exige rien de qui travaille dans un cabinet où il n\'est pas administrateur, même s\'il en administre un autre', async () => {
    const app = await getTestApp();
    const cabinetA = makeTenant();
    const cabinetB = makeTenant();
    const { userId } = makeUser(cabinetA, 'user');
    addMembership(userId, cabinetB, 'admin');
    const res = await request(app).get('/api/projects').set(authHeader(sessionOf(userId, 'aal1'))).set(tenantHeader(cabinetA));
    expect(res.status).toBe(200);
    const me = await request(app).get('/api/me').set(authHeader(sessionOf(userId, 'aal1'))).set(tenantHeader(cabinetA));
    expect(me.body.mfaEnrollmentRequired).toBe(false);
  });

  it('l\'exige dès que le cabinet servi est celui qu\'il administre', async () => {
    const app = await getTestApp();
    const cabinetA = makeTenant();
    const cabinetB = makeTenant();
    const { userId } = makeUser(cabinetA, 'user');
    addMembership(userId, cabinetB, 'admin');
    const res = await request(app).get('/api/projects').set(authHeader(sessionOf(userId, 'aal1'))).set(tenantHeader(cabinetB));
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('MFA_ENROLLMENT_REQUIRED');
  });

  it('sans en-tête, juge le cabinet par défaut', async () => {
    const app = await getTestApp();
    const cabinetA = makeTenant();
    const cabinetB = makeTenant();
    const { userId } = makeUser(cabinetA, 'admin');
    addMembership(userId, cabinetB, 'user');
    const res = await request(app).get('/api/projects').set(authHeader(sessionOf(userId, 'aal1')));
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('MFA_ENROLLMENT_REQUIRED');
    const ailleurs = await request(app).get('/api/projects').set(authHeader(sessionOf(userId, 'aal1'))).set(tenantHeader(cabinetB));
    expect(ailleurs.status).toBe(200);
  });

  it('exige le second facteur pour créer un jeton persistant dès que la personne administre un cabinet, même ailleurs', async () => {
    const app = await getTestApp();
    const cabinetA = makeTenant();
    const cabinetB = makeTenant();
    const { userId } = makeUser(cabinetA, 'user');
    addMembership(userId, cabinetB, 'admin');
    for (const path of ['/api/mcp/authorize', '/api/desktop/v1/devices', '/api/automation/api-keys', '/api/telegram/link-code']) {
      const res = await request(app).post(path).set(authHeader(sessionOf(userId, 'aal1'))).set(tenantHeader(cabinetA)).send({});
      expect(res.status, path).toBe(403);
      expect(res.body.code, path).toBe('MFA_ENROLLMENT_REQUIRED');
    }
  });

  it('ne demande rien à un invité ou un collaborateur qui n\'administre aucun cabinet, même pour créer un jeton', async () => {
    const app = await getTestApp();
    const tenantId = makeTenant();
    const { userId } = makeUser(tenantId, 'pm');
    const res = await request(app).post('/api/telegram/link-code').set(authHeader(sessionOf(userId, 'aal1'))).set(tenantHeader(tenantId)).send({});
    expect(res.body.code).not.toBe('MFA_ENROLLMENT_REQUIRED');
  });

  it('ne s\'applique pas quand l\'interrupteur de secours est coupé', async () => {
    const app = await getTestApp();
    process.env.MFA_REQUIRED_FOR_ADMINS = 'false';
    const tenantId = makeTenant();
    const { userId } = makeUser(tenantId, 'admin');
    const res = await request(app).get('/api/projects').set(authHeader(sessionOf(userId, 'aal1'))).set(tenantHeader(tenantId));
    expect(res.status).toBe(200);
  });

  it('un administrateur déjà protégé par TOTP reste régi par MFA_REQUIRED, pas par l\'inscription', async () => {
    const app = await getTestApp();
    avecFacteur();
    const tenantId = makeTenant();
    const { userId } = makeUser(tenantId, 'admin');
    const res = await request(app).get('/api/projects').set(authHeader(sessionOf(userId, 'aal1'))).set(tenantHeader(tenantId));
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('MFA_REQUIRED');
  });

  it('ne juge pas un jeton qui n\'est pas un JWT de session (le jeton d\'accès reste régi par sa propre révocation)', async () => {
    const app = await getTestApp();
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    const res = await request(app).get('/api/projects').set(authHeader(token)).set(tenantHeader(tenantId));
    expect(res.status).toBe(200);
  });
});
