// Renvoi de l'invitation d'un membre jamais connecté et lien à copier
// (server/routes/team.ts). Données synthétiques ; l'API d'administration d'Auth est simulée.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';

let app: Express;

beforeAll(async () => {
  app = await getTestApp();
});

afterEach(() => {
  vi.restoreAllMocks();
});

const authUser = (attrs: Record<string, unknown>) =>
  vi.spyOn(fakeSupabaseAdmin.auth.admin, 'getUserById').mockImplementation(async (id: string) => ({ data: { user: { id, ...attrs } }, error: null }) as any);

describe('POST /api/team/:id/resend-invite', () => {
  it("renvoie un lien d'invitation à un membre jamais connecté et le rend à l'administrateur", async () => {
    const tenantId = makeTenant();
    const admin = makeUser(tenantId, 'admin');
    const membre = makeUser(tenantId, 'user');
    authUser({ email: 'invite@example.test', last_sign_in_at: null });
    const spy = vi.spyOn(fakeSupabaseAdmin.auth.admin, 'generateLink');

    const res = await request(app).post(`/api/team/${membre.userId}/resend-invite`).set(authHeader(admin.token));
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.inviteLink).toContain('type=invite');
    expect(spy).toHaveBeenCalledWith(expect.objectContaining({ type: 'invite' }));
    // Sans SMTP configuré dans les tests, l'e-mail ne part pas et le motif est donné.
    expect(res.body.emailSent).toBe(false);
    expect(res.body.emailError).toMatch(/SMTP/);
  });

  it("se rabat sur un lien de récupération si Supabase refuse l'invitation", async () => {
    const tenantId = makeTenant();
    const admin = makeUser(tenantId, 'admin');
    const membre = makeUser(tenantId, 'user');
    authUser({ email: 'invite@example.test', last_sign_in_at: null });
    const original = fakeSupabaseAdmin.auth.admin.generateLink;
    vi.spyOn(fakeSupabaseAdmin.auth.admin, 'generateLink').mockImplementation(async (attrs: any) =>
      attrs.type === 'invite'
        ? ({ data: { user: null, properties: null }, error: { message: 'email_exists' } } as any)
        : original(attrs));

    const res = await request(app).post(`/api/team/${membre.userId}/resend-invite`).set(authHeader(admin.token));
    expect(res.status).toBe(200);
    expect(res.body.inviteLink).toContain('type=recovery');
  });

  it("refuse un compte déjà utilisé : son lien ouvrirait une session sans mot de passe", async () => {
    const tenantId = makeTenant();
    const admin = makeUser(tenantId, 'admin');
    const membre = makeUser(tenantId, 'user');
    authUser({ email: 'actif@example.test', last_sign_in_at: '2026-12-01T10:00:00Z' });
    const spy = vi.spyOn(fakeSupabaseAdmin.auth.admin, 'generateLink');

    const res = await request(app).post(`/api/team/${membre.userId}/resend-invite`).set(authHeader(admin.token));
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('INVITE_ALREADY_ACCEPTED');
    expect(JSON.stringify(res.body)).not.toContain('fake.supabase.test');
    expect(spy).not.toHaveBeenCalled();
  });

  it("est réservé aux administrateurs et refuse un membre d'un autre cabinet", async () => {
    const tenantId = makeTenant();
    const user = makeUser(tenantId, 'user');
    const admin = makeUser(tenantId, 'admin');
    const ailleurs = makeUser(makeTenant(), 'user');
    authUser({ email: 'x@example.test', last_sign_in_at: null });

    expect((await request(app).post(`/api/team/${user.userId}/resend-invite`).set(authHeader(user.token))).status).toBe(403);
    const res = await request(app).post(`/api/team/${ailleurs.userId}/resend-invite`).set(authHeader(admin.token));
    expect(res.status).toBe(404);
    expect(JSON.stringify(res.body)).not.toContain('fake.supabase.test');
  });
});

describe('POST /api/team', () => {
  it("rend le lien d'invitation quand l'e-mail n'a pas pu partir", async () => {
    const tenantId = makeTenant({ plan: 'pro' });
    const admin = makeUser(tenantId, 'admin');
    const res = await request(app).post('/api/team').set(authHeader(admin.token))
      .send({ name: 'Nouvelle Recrue', email: `recrue-${Date.now()}@example.test`, role: 'Member', system_role: 'user' });
    expect(res.status).toBe(201);
    expect(res.body.emailSent).toBe(false);
    expect(res.body.inviteLink).toContain('type=invite');
  });
});
