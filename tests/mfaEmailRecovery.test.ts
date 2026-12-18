// Récupération de la double authentification par code e-mail
// (POST /api/auth/mfa-recovery/request et /confirm, server/mfaEmailRecovery.ts).
// Données synthétiques ; l'API d'administration de Supabase Auth et l'envoi SMTP sont simulés.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';

const sendMail = vi.fn();
vi.mock('nodemailer', async (importOriginal) => {
  const actual: any = await importOriginal();
  const createTransport = () => ({ sendMail });
  return { ...actual, createTransport, default: { ...actual.default, createTransport } };
});

import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';
import { resetMfaEmailRecoveryState, MAX_ATTEMPTS, RESEND_MIN_MS, CODE_TTL_MS } from '../server/mfaEmailRecovery';
import { resetAalCache } from '../server/aalGuard';

let app: Express;
const listFactors = vi.fn();
const deleteFactor = vi.fn();
const realNow = Date.now.bind(Date);
let skewMs = 0;

beforeAll(async () => {
  process.env.SMTP_HOST = 'smtp.test';
  process.env.SMTP_USER = 'noreply@test.local';
  process.env.SMTP_PASS = 'secret';
  app = await getTestApp();
});

beforeEach(() => {
  skewMs = 0;
  vi.spyOn(Date, 'now').mockImplementation(() => realNow() + skewMs);
  resetMfaEmailRecoveryState();
  resetAalCache();
  delete process.env.MFA_EMAIL_RECOVERY;
  sendMail.mockReset().mockResolvedValue({ messageId: 'm1' });
  listFactors.mockReset().mockResolvedValue({ data: { factors: [{ id: 'f-totp' }, { id: 'f-pending' }] }, error: null });
  deleteFactor.mockReset().mockImplementation(async ({ id }: { id: string }) => ({ data: { id }, error: null }));
  (fakeSupabaseAdmin.auth.admin as any).mfa = { listFactors, deleteFactor };
});

afterEach(() => {
  vi.restoreAllMocks();
});

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
/** Jeton de forme JWT portant la revendication `aal`, rattaché à une personne existante. */
function sessionToken(userId: string, aal: 'aal1' | 'aal2') {
  const token = `h.${b64({ aal })}.${Math.random().toString(36).slice(2)}`;
  fakeSupabaseAdmin.registerUser(token, { id: userId, email: `${userId}@example.test` });
  return token;
}

const ask = (token: string, body: Record<string, unknown> = {}) =>
  request(app).post('/api/auth/mfa-recovery/request').set(authHeader(token)).send(body);
const confirm = (token: string, code: unknown) =>
  request(app).post('/api/auth/mfa-recovery/confirm').set(authHeader(token)).send({ code });

const codeSent = (): string => {
  const html: string = sendMail.mock.calls.find((c) => /code de récupération/i.test(c[0].subject))?.[0].html ?? '';
  return /letter-spacing[^>]*>(\d{8})</.exec(html)?.[1] ?? '';
};
const wrongCode = (good: string) => (good === '00000000' ? '11111111' : '00000000');

describe('POST /api/auth/mfa-recovery/request', () => {
  it("envoie le code à l'adresse du compte, jamais à une adresse du corps, sans le rendre dans la réponse", async () => {
    const { userId, token } = makeUser(makeTenant(), 'user');
    const res = await ask(token, { email: 'intrus@evil.test', to: 'intrus@evil.test' });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ success: true, expiresInSeconds: CODE_TTL_MS / 1000 });
    expect(JSON.stringify(res.body)).not.toMatch(/\d{8}/);
    expect(res.body.sentTo).toMatch(/^.\*\*\*@example\.test$/);
    expect(sendMail).toHaveBeenCalledTimes(1);
    expect(sendMail.mock.calls[0][0].to).toBe(`${userId}@example.test`);
    expect(codeSent()).toMatch(/^\d{8}$/);
  });

  it('refuse un compte sans second facteur et ne rien envoyer', async () => {
    listFactors.mockResolvedValue({ data: { factors: [] }, error: null });
    const { token } = makeUser(makeTenant(), 'user');
    const res = await ask(token);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('NO_SECOND_FACTOR');
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('impose 30 s entre deux envois puis 3 envois par heure', async () => {
    const { token } = makeUser(makeTenant(), 'user');
    expect((await ask(token)).status).toBe(200);

    const tooSoon = await ask(token);
    expect(tooSoon.status).toBe(429);
    expect(tooSoon.body.code).toBe('MFA_RECOVERY_TOO_SOON');

    skewMs += RESEND_MIN_MS + 1_000;
    expect((await ask(token)).status).toBe(200);
    skewMs += RESEND_MIN_MS + 1_000;
    expect((await ask(token)).status).toBe(200);
    skewMs += RESEND_MIN_MS + 1_000;
    const limited = await ask(token);
    expect(limited.status).toBe(429);
    expect(limited.body.code).toBe('MFA_RECOVERY_LIMIT');
    expect(sendMail).toHaveBeenCalledTimes(3);
  });

  it("répond 502 et ne garde aucun code si l'e-mail ne part pas", async () => {
    sendMail.mockRejectedValue(new Error('smtp down'));
    const { token } = makeUser(makeTenant(), 'user');
    const res = await ask(token);
    expect(res.status).toBe(502);
    expect(res.body.code).toBe('MFA_RECOVERY_EMAIL_FAILED');

    sendMail.mockResolvedValue({ messageId: 'm2' });
    const attempt = await confirm(token, '12345678');
    expect(attempt.status).toBe(400);
    expect(deleteFactor).not.toHaveBeenCalled();
  });

  it("s'arrête quand MFA_EMAIL_RECOVERY=false", async () => {
    process.env.MFA_EMAIL_RECOVERY = 'false';
    const { token } = makeUser(makeTenant(), 'user');
    const res = await ask(token);
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('MFA_EMAIL_RECOVERY_DISABLED');
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('refuse une session déjà vérifiée en aal2', async () => {
    const { userId } = makeUser(makeTenant(), 'user');
    const res = await ask(sessionToken(userId, 'aal2'));
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('MFA_RECOVERY_NOT_NEEDED');
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('refuse sans session', async () => {
    const res = await request(app).post('/api/auth/mfa-recovery/request').send({});
    expect(res.status).toBe(401);
  });
});

describe('POST /api/auth/mfa-recovery/confirm', () => {
  it('supprime tous les facteurs, trace l\'usage et prévient la personne et les administrateurs', async () => {
    const tenantId = makeTenant();
    const admin = makeUser(tenantId, 'admin');
    const membre = makeUser(tenantId, 'user');
    expect((await ask(membre.token)).status).toBe(200);
    const code = codeSent();
    sendMail.mockClear();

    const res = await confirm(membre.token, ` ${code.slice(0, 4)} ${code.slice(4)} `);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ success: true, removed: 2 });
    expect(deleteFactor).toHaveBeenCalledWith({ id: 'f-totp', userId: membre.userId });
    expect(deleteFactor).toHaveBeenCalledWith({ id: 'f-pending', userId: membre.userId });

    const audit = fakeSupabaseAdmin.getTable('admin_audit_log').find((r: any) => r.action === 'security.mfa_email_recovery' && r.actor_user_id === membre.userId);
    expect(audit?.target_tenant_id).toBe(tenantId);
    const trace = fakeSupabaseAdmin.getTable('activities').find((a: any) => a.tenant_id === tenantId && String(a.action).includes('par code e-mail'));
    expect(trace).toBeTruthy();

    const recipients = sendMail.mock.calls.map((c) => c[0].to as string);
    expect(recipients).toContain(`${membre.userId}@example.test`);
    expect(recipients.some((to) => to.includes(`${admin.userId}@example.test`))).toBe(true);
  });

  it('ne sert qu\'une fois', async () => {
    const { token } = makeUser(makeTenant(), 'user');
    await ask(token);
    const code = codeSent();
    expect((await confirm(token, code)).status).toBe(200);
    const again = await confirm(token, code);
    expect(again.status).toBe(400);
    expect(again.body.code).toBe('MFA_RECOVERY_CODE_INVALID');
  });

  it('refuse un code faux, puis verrouille après le nombre d\'essais permis', async () => {
    const { token } = makeUser(makeTenant(), 'user');
    await ask(token);
    const good = codeSent();
    const bad = wrongCode(good);

    for (let i = 1; i < MAX_ATTEMPTS; i += 1) {
      const res = await confirm(token, bad);
      expect(res.status).toBe(400);
      expect(res.body.attemptsLeft).toBe(MAX_ATTEMPTS - i);
    }
    const locked = await confirm(token, bad);
    expect(locked.status).toBe(429);
    expect(locked.body.code).toBe('MFA_RECOVERY_LOCKED');

    // Même le bon code ne passe plus : il faut en redemander un.
    expect((await confirm(token, good)).status).toBe(400);
    expect(deleteFactor).not.toHaveBeenCalled();
  });

  it('refuse un code expiré', async () => {
    const { token } = makeUser(makeTenant(), 'user');
    await ask(token);
    const code = codeSent();
    skewMs += CODE_TTL_MS + 1_000;
    expect((await confirm(token, code)).status).toBe(400);
    expect(deleteFactor).not.toHaveBeenCalled();
  });

  it('refuse un code mal formé ou sans demande préalable', async () => {
    const { token } = makeUser(makeTenant(), 'user');
    for (const code of ['', 'abcdefgh', '1234567', '123456789', undefined, 12345678]) {
      expect((await confirm(token, code)).status).toBe(400);
    }
    expect((await confirm(token, '12345678')).status).toBe(400);
    expect(deleteFactor).not.toHaveBeenCalled();
  });

  it('un code demandé par une personne ne sert pas à une autre', async () => {
    const tenantId = makeTenant();
    const a = makeUser(tenantId, 'user');
    const b = makeUser(tenantId, 'user');
    await ask(a.token);
    const res = await confirm(b.token, codeSent());
    expect(res.status).toBe(400);
    expect(deleteFactor).not.toHaveBeenCalledWith(expect.objectContaining({ userId: b.userId }));
  });

  it("répond 502 avec le nombre supprimé si l'API d'administration échoue en cours de route", async () => {
    deleteFactor
      .mockResolvedValueOnce({ data: { id: 'f-totp' }, error: null })
      .mockResolvedValueOnce({ data: null, error: { message: 'boom' } });
    const { token } = makeUser(makeTenant(), 'user');
    await ask(token);
    const res = await confirm(token, codeSent());
    expect(res.status).toBe(502);
    expect(res.body.removed).toBe(1);
  });
});

describe('contrôle aal2 : seule la récupération reste ouverte à une session aal1', () => {
  it('une session aal1 protégée par TOTP accède à la récupération mais pas au reste de /api', async () => {
    (fakeSupabaseAdmin.auth as any).mfa = {
      getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: 'aal1', nextLevel: 'aal2' }, error: null }),
    };
    try {
      const { userId } = makeUser(makeTenant(), 'user');
      const token = sessionToken(userId, 'aal1');

      const blocked = await request(app).get('/api/team').set(authHeader(token));
      expect(blocked.status).toBe(403);
      expect(blocked.body.code).toBe('MFA_REQUIRED');

      const open = await ask(token);
      expect(open.status).toBe(200);
      const done = await confirm(token, codeSent());
      expect(done.status).toBe(200);
    } finally {
      delete (fakeSupabaseAdmin.auth as any).mfa;
    }
  });
});
