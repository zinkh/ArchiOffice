// Second facteur des connexions au cloud du poste de bureau (server/cloudMfa.ts).
// Le client Supabase est remplacé par un double : on vérifie ce que le module
// décide (demander le code, refuser, ouvrir), jamais Supabase lui-même.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MFA_MAX_ATTEMPTS, MFA_TICKET_TTL_MS, resetPendingCloudMfaChallenges, signInCloudWithMfa,
} from '../server/cloudMfa';

interface FakeOptions {
  signInError?: string;
  aal?: { currentLevel: string; nextLevel: string } | null;
  aalError?: boolean;
  totp?: { id: string }[];
  verifyError?: boolean;
  aalAfterVerify?: string;
  noSessionAfterVerify?: boolean;
}

function fakeClient(opts: FakeOptions = {}) {
  const calls = { verify: 0, signIn: 0 };
  let level = 'aal1';
  const session = { access_token: 'jwt', refresh_token: 'refresh-1', user: { id: 'cloud-user' } };
  const client = {
    auth: {
      signInWithPassword: async () => {
        calls.signIn += 1;
        if (opts.signInError) return { data: { session: null }, error: { message: opts.signInError } };
        return { data: { session }, error: null };
      },
      getSession: async () => ({ data: { session: opts.noSessionAfterVerify ? null : session } }),
      mfa: {
        getAuthenticatorAssuranceLevel: async () => {
          if (opts.aalError) return { data: null, error: { message: 'boom' } };
          if (level === 'aal2') return { data: { currentLevel: opts.aalAfterVerify ?? 'aal2', nextLevel: 'aal2' }, error: null };
          return { data: opts.aal ?? { currentLevel: 'aal1', nextLevel: 'aal1' }, error: null };
        },
        listFactors: async () => ({ data: { totp: opts.totp ?? [{ id: 'factor-1' }] }, error: null }),
        challengeAndVerify: async () => {
          calls.verify += 1;
          if (opts.verifyError) return { data: null, error: { message: 'invalid' } };
          level = 'aal2';
          return { data: {}, error: null };
        },
      },
    },
  };
  return { client: client as any, calls };
}

const PROTEGE = { currentLevel: 'aal1', nextLevel: 'aal2' };

function params(client: any, extra: Record<string, unknown> = {}) {
  return {
    flow: 'link' as const,
    email: 'Architecte@Cabinet.test',
    password: 'motdepasse',
    createClient: () => client,
    invalidCredentialsMessage: 'Identifiants invalides',
    ...extra,
  };
}

async function demanderLeCode(opts: FakeOptions = {}) {
  const fake = fakeClient({ aal: PROTEGE, ...opts });
  const first = await signInCloudWithMfa(params(fake.client));
  if (first.ok) throw new Error('un défi était attendu');
  return { fake, ticket: String(first.body.mfa_ticket), first };
}

beforeEach(() => resetPendingCloudMfaChallenges());
afterEach(() => vi.useRealTimers());

describe('connexion cloud : compte sans double authentification', () => {
  it('ouvre la session sans rien demander de plus', async () => {
    const { client } = fakeClient();
    const result = await signInCloudWithMfa(params(client));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.session.refresh_token).toBe('refresh-1');
  });

  it('refuse un mauvais mot de passe', async () => {
    const { client } = fakeClient({ signInError: 'Invalid login credentials' });
    const result = await signInCloudWithMfa(params(client));
    expect(result).toMatchObject({ ok: false, status: 401 });
  });

  it('rend une erreur 500 quand le client cloud ne peut pas être créé', async () => {
    const result = await signInCloudWithMfa(params(null, { createClient: () => { throw new Error('CLOUD_SUPABASE_URL manquant'); } }));
    expect(result).toMatchObject({ ok: false, status: 500, body: { error: 'CLOUD_SUPABASE_URL manquant' } });
  });
});

describe('connexion cloud : compte protégé par TOTP', () => {
  it('demande le code (202) au lieu d\'ouvrir la session, sans exposer de session', async () => {
    const { first } = await demanderLeCode();
    expect(first).toMatchObject({ ok: false, status: 202 });
    expect((first as any).body.mfa_required).toBe(true);
    expect(String((first as any).body.mfa_ticket)).toMatch(/^[0-9a-f]{48}$/);
    expect(JSON.stringify(first)).not.toMatch(/refresh|jwt|motdepasse/);
  });

  it('ouvre la session avec le bon code, au niveau aal2', async () => {
    const { fake, ticket } = await demanderLeCode();
    const result = await signInCloudWithMfa(params(fake.client, { password: undefined, mfaTicket: ticket, mfaCode: '123456' }));
    expect(result.ok).toBe(true);
    expect(fake.calls.verify).toBe(1);
  });

  it('un défi ne sert qu\'une fois', async () => {
    const { fake, ticket } = await demanderLeCode();
    const answer = { password: undefined, mfaTicket: ticket, mfaCode: '123456' };
    expect((await signInCloudWithMfa(params(fake.client, answer))).ok).toBe(true);
    const second = await signInCloudWithMfa(params(fake.client, answer));
    expect(second).toMatchObject({ ok: false, status: 401, body: { code: 'MFA_EXPIRED' } });
  });

  it('refuse un mauvais code mais garde le défi utilisable', async () => {
    const { fake, ticket } = await demanderLeCode({ verifyError: true });
    const result = await signInCloudWithMfa(params(fake.client, { mfaTicket: ticket, mfaCode: '000000' }));
    expect(result).toMatchObject({ ok: false, status: 401, body: { code: 'MFA_INVALID' } });
  });

  it(`détruit le défi après ${MFA_MAX_ATTEMPTS} mauvais codes`, async () => {
    const { fake, ticket } = await demanderLeCode({ verifyError: true });
    let last: any;
    for (let i = 0; i < MFA_MAX_ATTEMPTS; i++) {
      last = await signInCloudWithMfa(params(fake.client, { mfaTicket: ticket, mfaCode: '000000' }));
    }
    expect(last.body.code).toBe('MFA_EXPIRED');
    const after = await signInCloudWithMfa(params(fake.client, { mfaTicket: ticket, mfaCode: '123456' }));
    expect(after).toMatchObject({ ok: false, body: { code: 'MFA_EXPIRED' } });
    expect(fake.calls.verify).toBe(MFA_MAX_ATTEMPTS);
  });

  it('un code mal formé est refusé sans consommer d\'essai ni appeler Supabase', async () => {
    const { fake, ticket } = await demanderLeCode({ verifyError: true });
    for (const bad of ['12345', 'abcdef', '1234567', '', undefined]) {
      const result = await signInCloudWithMfa(params(fake.client, { mfaTicket: ticket, mfaCode: bad }));
      expect(result).toMatchObject({ ok: false, status: 400, body: { code: 'MFA_CODE_FORMAT' } });
    }
    expect(fake.calls.verify).toBe(0);
  });

  it('refuse un défi présenté à une autre route', async () => {
    const { fake, ticket } = await demanderLeCode();
    const result = await signInCloudWithMfa(params(fake.client, { flow: 'upgrade', mfaTicket: ticket, mfaCode: '123456' }));
    expect(result).toMatchObject({ ok: false, status: 401, body: { code: 'MFA_EXPIRED' } });
    expect(fake.calls.verify).toBe(0);
  });

  it('refuse un défi présenté pour une autre adresse', async () => {
    const { fake, ticket } = await demanderLeCode();
    const result = await signInCloudWithMfa(params(fake.client, { email: 'autre@cabinet.test', mfaTicket: ticket, mfaCode: '123456' }));
    expect(result).toMatchObject({ ok: false, status: 401, body: { code: 'MFA_EXPIRED' } });
  });

  it('compare l\'adresse sans tenir compte de la casse ni des espaces', async () => {
    const { fake, ticket } = await demanderLeCode();
    const result = await signInCloudWithMfa(params(fake.client, { email: '  architecte@cabinet.TEST ', mfaTicket: ticket, mfaCode: '123456' }));
    expect(result.ok).toBe(true);
  });

  it('un défi expire au bout de 5 minutes', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-05T10:00:00Z'));
    const { fake, ticket } = await demanderLeCode();
    vi.setSystemTime(new Date(Date.now() + MFA_TICKET_TTL_MS + 1000));
    const result = await signInCloudWithMfa(params(fake.client, { mfaTicket: ticket, mfaCode: '123456' }));
    expect(result).toMatchObject({ ok: false, status: 401, body: { code: 'MFA_EXPIRED' } });
    expect(fake.calls.verify).toBe(0);
  });

  it('refuse un ticket inconnu', async () => {
    const { client } = fakeClient();
    const result = await signInCloudWithMfa(params(client, { mfaTicket: 'inconnu', mfaCode: '123456' }));
    expect(result).toMatchObject({ ok: false, status: 401, body: { code: 'MFA_EXPIRED' } });
  });

  it('refuse un compte dont le facteur n\'est pas un TOTP vérifié', async () => {
    const fake = fakeClient({ aal: PROTEGE, totp: [] });
    const result = await signInCloudWithMfa(params(fake.client));
    expect(result).toMatchObject({ ok: false, status: 403, body: { code: 'MFA_UNSUPPORTED' } });
  });
});

describe('connexion cloud : le contrôle refuse quand il ne peut pas conclure', () => {
  it('refuse si le niveau d\'authentification est illisible après le mot de passe', async () => {
    const { client } = fakeClient({ aalError: true });
    const result = await signInCloudWithMfa(params(client));
    expect(result).toMatchObject({ ok: false, status: 502 });
  });

  it('refuse si la session n\'est pas passée en aal2 après le bon code', async () => {
    const { fake, ticket } = await demanderLeCode({ aalAfterVerify: 'aal1' });
    const result = await signInCloudWithMfa(params(fake.client, { mfaTicket: ticket, mfaCode: '123456' }));
    expect(result).toMatchObject({ ok: false, status: 502 });
  });

  it('refuse si la session a disparu après la vérification', async () => {
    const { fake, ticket } = await demanderLeCode({ noSessionAfterVerify: true });
    const result = await signInCloudWithMfa(params(fake.client, { mfaTicket: ticket, mfaCode: '123456' }));
    expect(result).toMatchObject({ ok: false, status: 502 });
  });
});
