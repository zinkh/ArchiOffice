// Contrôle du second facteur côté serveur (server/aalGuard.ts, branché dans le
// middleware d'authentification de /api). Une session aal1 d'un compte protégé
// par TOTP ne doit rien ouvrir, quel que soit le client.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import {
  AAL_CACHE_TTL_MS, aalClaim, checkSessionAal, resetAalCache,
} from '../server/aalGuard';
import {
  authHeader, fakeSupabaseAdmin, getTestApp, makeTenant, makeUser, tenantHeader,
} from './testServer';

/** Un jeton au format JWT dont seule la revendication `aal` nous intéresse. */
function jwtWith(aal: string | undefined, extra: Record<string, unknown> = {}): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: 'u', ...(aal ? { aal } : {}), ...extra })}.signature`;
}

type AalAnswer = { data: { currentLevel: string | null; nextLevel: string | null } | null; error: unknown };

function fakeAdmin(answer: () => Promise<AalAnswer>) {
  const calls = { aal: 0 };
  const client = {
    auth: {
      mfa: {
        getAuthenticatorAssuranceLevel: async () => {
          calls.aal += 1;
          return answer();
        },
      },
    },
  };
  return { client: client as any, calls };
}

const PROTEGE: AalAnswer = { data: { currentLevel: 'aal1', nextLevel: 'aal2' }, error: null };
const SANS_MFA: AalAnswer = { data: { currentLevel: 'aal1', nextLevel: 'aal1' }, error: null };

beforeEach(() => resetAalCache());
afterEach(() => vi.useRealTimers());

describe('aalClaim', () => {
  it('lit la revendication aal', () => {
    expect(aalClaim(jwtWith('aal2'))).toBe('aal2');
    expect(aalClaim(jwtWith('aal1'))).toBe('aal1');
  });

  it('rend null pour ce qui n\'est pas un JWT ou n\'a pas de revendication', () => {
    expect(aalClaim('token-opaque')).toBeNull();
    expect(aalClaim(jwtWith(undefined))).toBeNull();
    expect(aalClaim('a.%%%.c')).toBeNull();
  });
});

describe('checkSessionAal', () => {
  it('laisse passer une session aal2 sans appel à Supabase', async () => {
    const { client, calls } = fakeAdmin(async () => PROTEGE);
    expect(await checkSessionAal(client, 'u1', jwtWith('aal2'))).toEqual({ ok: true });
    expect(calls.aal).toBe(0);
  });

  it('ne juge pas un jeton qui n\'a pas la forme d\'un JWT Supabase', async () => {
    const { client, calls } = fakeAdmin(async () => PROTEGE);
    expect(await checkSessionAal(client, 'u1', 'token-opaque')).toEqual({ ok: true });
    expect(calls.aal).toBe(0);
  });

  it('refuse (403 MFA_REQUIRED) une session aal1 d\'un compte protégé', async () => {
    const { client } = fakeAdmin(async () => PROTEGE);
    const verdict = await checkSessionAal(client, 'u1', jwtWith('aal1'));
    expect(verdict).toMatchObject({ ok: false, status: 403, body: { code: 'MFA_REQUIRED' } });
  });

  it('laisse passer une session aal1 d\'un compte sans second facteur', async () => {
    const { client } = fakeAdmin(async () => SANS_MFA);
    // `noSecondFactor` permet à adminMfaPolicy.ts d'exiger l'inscription d'un administrateur.
    expect(await checkSessionAal(client, 'u1', jwtWith('aal1'))).toEqual({ ok: true, noSecondFactor: true });
  });

  it('met en cache « pas de second facteur » pour 60 s, puis réinterroge', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-05T10:00:00Z'));
    const { client, calls } = fakeAdmin(async () => SANS_MFA);
    await checkSessionAal(client, 'u1', jwtWith('aal1'));
    await checkSessionAal(client, 'u1', jwtWith('aal1'));
    expect(calls.aal).toBe(1);
    vi.setSystemTime(new Date(Date.now() + AAL_CACHE_TTL_MS + 1));
    await checkSessionAal(client, 'u1', jwtWith('aal1'));
    expect(calls.aal).toBe(2);
  });

  it('ne met jamais un refus en cache', async () => {
    const { client, calls } = fakeAdmin(async () => PROTEGE);
    await checkSessionAal(client, 'u1', jwtWith('aal1'));
    await checkSessionAal(client, 'u1', jwtWith('aal1'));
    expect(calls.aal).toBe(2);
  });

  it('le cache d\'une personne ne profite pas à une autre', async () => {
    const answers = [SANS_MFA, PROTEGE];
    const { client } = fakeAdmin(async () => answers.shift()!);
    expect(await checkSessionAal(client, 'u1', jwtWith('aal1'))).toEqual({ ok: true, noSecondFactor: true });
    expect(await checkSessionAal(client, 'u2', jwtWith('aal1'))).toMatchObject({ ok: false, status: 403 });
  });

  it('refuse (503) quand le niveau est illisible : erreur, absence de données ou exception', async () => {
    const cases: Array<() => Promise<AalAnswer>> = [
      async () => ({ data: null, error: { message: 'boom' } }),
      async () => ({ data: null, error: null }),
      async () => { throw new Error('réseau'); },
    ];
    for (const answer of cases) {
      const { client } = fakeAdmin(answer);
      expect(await checkSessionAal(client, 'u1', jwtWith('aal1'))).toMatchObject({
        ok: false, status: 503, body: { code: 'MFA_CHECK_FAILED' },
      });
    }
  });

  it('un échec n\'est pas mis en cache', async () => {
    const answers: Array<() => Promise<AalAnswer>> = [
      async () => ({ data: null, error: { message: 'boom' } }),
      async () => SANS_MFA,
    ];
    const { client } = fakeAdmin(async () => answers.shift()!());
    expect(await checkSessionAal(client, 'u1', jwtWith('aal1'))).toMatchObject({ ok: false, status: 503 });
    expect(await checkSessionAal(client, 'u1', jwtWith('aal1'))).toEqual({ ok: true, noSecondFactor: true });
  });

  it('une session qui passe en aal2 n\'est plus interrogée, même après un refus', async () => {
    const { client, calls } = fakeAdmin(async () => PROTEGE);
    await checkSessionAal(client, 'u1', jwtWith('aal1'));
    expect(await checkSessionAal(client, 'u1', jwtWith('aal2'))).toEqual({ ok: true });
    expect(calls.aal).toBe(1);
  });
});

describe('middleware /api : le contrôle s\'applique à toute l\'API', () => {
  async function protectedAccount() {
    const tenantId = makeTenant();
    const { userId } = makeUser(tenantId, 'admin');
    // Le double d'administration de ce fichier sait répondre au niveau d'authentification.
    (fakeSupabaseAdmin.auth as any).mfa = {
      getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: 'aal1', nextLevel: 'aal2' }, error: null }),
    };
    const aal1 = jwtWith('aal1');
    const aal2 = jwtWith('aal2');
    fakeSupabaseAdmin.registerUser(aal1, { id: userId, email: `${userId}@example.test` });
    fakeSupabaseAdmin.registerUser(aal2, { id: userId, email: `${userId}@example.test` });
    return { tenantId, aal1, aal2 };
  }

  it('refuse une session aal1 en 403 MFA_REQUIRED sur une route quelconque', async () => {
    const app = await getTestApp();
    const { tenantId, aal1 } = await protectedAccount();
    const res = await request(app).get('/api/projects').set(authHeader(aal1)).set(tenantHeader(tenantId));
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('MFA_REQUIRED');
  });

  it('accepte la même personne en aal2', async () => {
    const app = await getTestApp();
    const { tenantId, aal2 } = await protectedAccount();
    const res = await request(app).get('/api/projects').set(authHeader(aal2)).set(tenantHeader(tenantId));
    expect(res.status).toBe(200);
  });

  it('ne gêne pas les routes publiques', async () => {
    const app = await getTestApp();
    await protectedAccount();
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
  });

  it('refuse (503) une session aal1 quand Supabase ne répond pas sur le niveau', async () => {
    const app = await getTestApp();
    const { tenantId, aal1 } = await protectedAccount();
    (fakeSupabaseAdmin.auth as any).mfa = {
      getAuthenticatorAssuranceLevel: async () => ({ data: null, error: { message: 'indisponible' } }),
    };
    resetAalCache();
    const res = await request(app).get('/api/projects').set(authHeader(aal1)).set(tenantHeader(tenantId));
    expect(res.status).toBe(503);
    expect(res.body.code).toBe('MFA_CHECK_FAILED');
  });
});
