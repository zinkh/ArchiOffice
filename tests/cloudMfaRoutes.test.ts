// Second facteur TOTP sur les trois routes de connexion au cloud du client de
// bureau (server/cloudLinkRoutes.ts : /cloud-link et /cloud-link-reconnect ;
// server/localCloudUpgrade.ts : /cloud-link-upgrade). Le client cloud est
// simulé : on vérifie que chaque route demande le code AVANT d'écrire quoi que
// ce soit, qu'elle relaie le code à Supabase, et qu'un défi ne passe pas d'une
// route à l'autre. La logique du défi elle-même est testée dans cloudMfa.test.ts.
import { describe, expect, it, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { FakeSupabaseAdmin } from './fakeSupabaseAdmin';

const mocks = vi.hoisted(() => ({
  signIn: vi.fn(),
  verify: vi.fn(),
  aal: vi.fn(),
}));

const SESSION = { access_token: 'jwt', refresh_token: 'refresh-1', user: { id: 'cu1' } };

vi.mock('../server/cloudSyncClient', async (importOriginal) => {
  const original = await importOriginal<typeof import('../server/cloudSyncClient')>();
  return {
    ...original,
    createCloudSupabaseClient: () => ({
      // Après la connexion, les routes lisent le profil cloud : on répond par une
      // erreur franche, ce qui les arrête proprement (seul le second facteur compte ici).
      from: () => {
        const stop: any = new Proxy(() => stop, {
          get: (_t, prop) => (prop === 'then'
            ? (resolve: (v: unknown) => void) => resolve({ data: null, error: { message: 'profil indisponible (test)' } })
            : stop),
          apply: () => stop,
        });
        return stop;
      },
      auth: {
        signInWithPassword: mocks.signIn,
        getSession: async () => ({ data: { session: SESSION } }),
        mfa: {
          getAuthenticatorAssuranceLevel: mocks.aal,
          listFactors: async () => ({ data: { totp: [{ id: 'factor-1' }] }, error: null }),
          challengeAndVerify: mocks.verify,
        },
      },
    }) as any,
  };
});

// Le chiffrement du jeton passe par le canal IPC d'Electron (absent en test) et
// le rattrapage de l'abonnement lit le cloud : aucun des deux n'est l'objet ici.
vi.mock('../server/ipcCrypto', () => ({
  encryptForStorage: async (value: string) => `enc:${value}`,
  decryptFromStorage: async (value: string) => value.replace(/^enc:/, ''),
}));
vi.mock('../server/cloudTenantPlan', () => ({ pullTenantPlan: async () => {} }));

let dataDir: string;
let app: express.Express;

async function setupApp() {
  const { createCloudLinkRouter } = await import('../server/cloudLinkRoutes');
  const { createLocalCloudUpgradeRouter } = await import('../server/localCloudUpgrade');
  const supabaseAdmin = new FakeSupabaseAdmin() as any;
  const activate = async () => {};
  const a = express();
  a.use(createCloudLinkRouter(supabaseAdmin, activate));
  a.use(createLocalCloudUpgradeRouter(supabaseAdmin, activate));
  return a;
}

function useFreshDataDir() {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'archioffice-mfa-'));
  process.env.OFFLINE_DATA_DIR = dataDir;
}

/** Poste lié, import terminé : le cas de /cloud-link-reconnect. */
async function linkedStation() {
  const { writeLocalAccount, signLocalJwt } = await import('../server/offlineAccount');
  const { writeCloudLinkState } = await import('../server/cloudLinkState');
  writeLocalAccount({ userId: 'u1', tenantId: 't1', email: 'a@b.test', agencyName: 'AAZS', passwordHash: 'x' });
  writeCloudLinkState({
    tenantId: 't1', cloudUserId: 'cu1', email: 'a@b.test', linkedAt: new Date().toISOString(),
    importCompleted: true, initialWatermarkId: 0, installId: 'i1',
  });
  return `Bearer ${signLocalJwt('u1')}`;
}

/** Poste en compte local : le cas de /cloud-link-upgrade. */
async function localStation() {
  const { writeLocalAccount, signLocalJwt } = await import('../server/offlineAccount');
  writeLocalAccount({ userId: 'u2', tenantId: 't2', email: 'local@archioffice.local', agencyName: 'AAZS', passwordHash: 'x' });
  return `Bearer ${signLocalJwt('u2')}`;
}

beforeAll(async () => {
  useFreshDataDir();
  process.env.OFFLINE_PG_URL = 'postgres://invalide.test/db';
  app = await setupApp();
});

afterAll(() => {
  fs.rmSync(dataDir, { recursive: true, force: true });
});

beforeEach(async () => {
  const { resetPendingCloudMfaChallenges } = await import('../server/cloudMfa');
  resetPendingCloudMfaChallenges();
  // Compte protégé : aal1 avant le code, aal2 après.
  let verified = false;
  mocks.signIn.mockReset().mockResolvedValue({ data: { session: SESSION }, error: null });
  mocks.verify.mockReset().mockImplementation(async () => { verified = true; return { data: {}, error: null }; });
  mocks.aal.mockReset().mockImplementation(async () => ({
    data: verified ? { currentLevel: 'aal2', nextLevel: 'aal2' } : { currentLevel: 'aal1', nextLevel: 'aal2' },
    error: null,
  }));
});

describe('POST /cloud-link avec un compte protégé', () => {
  it('demande le code (202) sans créer de compte local ni de lien', async () => {
    useFreshDataDir();
    const res = await request(app).post('/cloud-link')
      .send({ email: 'a@b.test', password: 'pw', localPassword: 'longenough' });
    expect(res.status).toBe(202);
    expect(res.body.mfa_required).toBe(true);
    expect(res.body.mfa_ticket).toMatch(/^[0-9a-f]{48}$/);
    expect(JSON.stringify(res.body)).not.toMatch(/refresh|access_token|longenough/);
    const { readCloudLinkState } = await import('../server/cloudLinkState');
    expect(readCloudLinkState()).toBeNull();
    expect(mocks.verify).not.toHaveBeenCalled();
  });

  it('relaie le code à Supabase au second temps, sans redemander le mot de passe', async () => {
    useFreshDataDir();
    const first = await request(app).post('/cloud-link')
      .send({ email: 'a@b.test', password: 'pw', localPassword: 'longenough' });
    await request(app).post('/cloud-link')
      .send({ email: 'a@b.test', localPassword: 'longenough', mfaTicket: first.body.mfa_ticket, mfaCode: '123456' });
    expect(mocks.verify).toHaveBeenCalledWith({ factorId: 'factor-1', code: '123456' });
    expect(mocks.signIn).toHaveBeenCalledTimes(1);
  });

  it('refuse un ticket inconnu', async () => {
    useFreshDataDir();
    const res = await request(app).post('/cloud-link')
      .send({ email: 'a@b.test', localPassword: 'longenough', mfaTicket: 'inconnu', mfaCode: '123456' });
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('MFA_EXPIRED');
    expect(mocks.verify).not.toHaveBeenCalled();
  });
});

describe('POST /cloud-link-reconnect avec un compte protégé', () => {
  it('demande le code et ne stocke aucun jeton avant qu\'il soit bon', async () => {
    useFreshDataDir();
    const auth = await linkedStation();
    const res = await request(app).post('/cloud-link-reconnect').set('Authorization', auth).send({ password: 'pw' });
    expect(res.status).toBe(202);
    expect(res.body.mfa_required).toBe(true);
    const { readEncryptedCloudSession } = await import('../server/cloudLinkState');
    expect(readEncryptedCloudSession()).toBeNull();
  });

  it('relaie le code au second temps', async () => {
    useFreshDataDir();
    const auth = await linkedStation();
    const first = await request(app).post('/cloud-link-reconnect').set('Authorization', auth).send({ password: 'pw' });
    const { readEncryptedCloudSession } = await import('../server/cloudLinkState');
    expect(readEncryptedCloudSession()).toBeNull();
    const second = await request(app).post('/cloud-link-reconnect').set('Authorization', auth)
      .send({ mfaTicket: first.body.mfa_ticket, mfaCode: '654321' });
    expect(mocks.verify).toHaveBeenCalledWith({ factorId: 'factor-1', code: '654321' });
    expect(second.status).toBe(200);
    // Le jeton de rafraîchissement n'est écrit qu'une fois le code accepté.
    expect(readEncryptedCloudSession()).toBe('enc:refresh-1');
  });

  it('un mauvais code ne stocke rien', async () => {
    useFreshDataDir();
    const auth = await linkedStation();
    const first = await request(app).post('/cloud-link-reconnect').set('Authorization', auth).send({ password: 'pw' });
    mocks.verify.mockResolvedValueOnce({ data: null, error: { message: 'invalid' } });
    const second = await request(app).post('/cloud-link-reconnect').set('Authorization', auth)
      .send({ mfaTicket: first.body.mfa_ticket, mfaCode: '000000' });
    expect(second.status).toBe(401);
    expect(second.body.code).toBe('MFA_INVALID');
    const { readEncryptedCloudSession } = await import('../server/cloudLinkState');
    expect(readEncryptedCloudSession()).toBeNull();
  });
});

describe('POST /cloud-link-upgrade avec un compte protégé', () => {
  it('demande le code (202) avant tout export', async () => {
    useFreshDataDir();
    const auth = await localStation();
    const res = await request(app).post('/cloud-link-upgrade').set('Authorization', auth)
      .send({ email: 'a@b.test', password: 'pw' });
    expect(res.status).toBe(202);
    expect(res.body.mfa_required).toBe(true);
    expect(res.body.exportJobId).toBeUndefined();
  });

  it('relaie le code au second temps', async () => {
    useFreshDataDir();
    const auth = await localStation();
    const first = await request(app).post('/cloud-link-upgrade').set('Authorization', auth)
      .send({ email: 'a@b.test', password: 'pw' });
    await request(app).post('/cloud-link-upgrade').set('Authorization', auth)
      .send({ email: 'a@b.test', mfaTicket: first.body.mfa_ticket, mfaCode: '111222' });
    expect(mocks.verify).toHaveBeenCalledWith({ factorId: 'factor-1', code: '111222' });
  });
});

describe('un défi ne passe pas d\'une route à l\'autre', () => {
  it('un ticket obtenu pour la liaison est refusé par la bascule', async () => {
    useFreshDataDir();
    // /cloud-link refuse un poste qui a déjà un compte local : le défi de liaison
    // est donc demandé AVANT de créer le compte local de la bascule.
    const first = await request(app).post('/cloud-link')
      .send({ email: 'a@b.test', password: 'pw', localPassword: 'longenough' });
    expect(first.status).toBe(202);
    const auth = await localStation();
    const res = await request(app).post('/cloud-link-upgrade').set('Authorization', auth)
      .send({ email: 'a@b.test', mfaTicket: first.body.mfa_ticket, mfaCode: '123456' });
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('MFA_EXPIRED');
    expect(mocks.verify).not.toHaveBeenCalled();
  });
});
