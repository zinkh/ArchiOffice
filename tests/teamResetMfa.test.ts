// Réinitialisation de la double authentification d'un membre par un administrateur
// (POST /api/team/:id/reset-mfa, server/routes/team.ts). Données synthétiques ;
// l'API d'administration de Supabase Auth est simulée.
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, addMembership, authHeader } from './testServer';

let app: Express;

const listFactors = vi.fn();
const deleteFactor = vi.fn();

beforeAll(async () => {
  app = await getTestApp();
});

beforeEach(() => {
  listFactors.mockReset().mockResolvedValue({ data: { factors: [{ id: 'f-totp' }, { id: 'f-pending' }] }, error: null });
  deleteFactor.mockReset().mockImplementation(async ({ id }: { id: string }) => ({ data: { id }, error: null }));
  (fakeSupabaseAdmin.auth.admin as any).mfa = { listFactors, deleteFactor };
});

const reset = (adminToken: string, memberId: string, body: Record<string, unknown> = { confirm: true }) =>
  request(app).post(`/api/team/${memberId}/reset-mfa`).set(authHeader(adminToken)).send(body);

const traceOf = (tenantId: string) => fakeSupabaseAdmin.getTable('activities').find(
  (a) => a.tenant_id === tenantId && String(a.action).includes('double authentification'),
);

describe('POST /api/team/:id/reset-mfa', () => {
  it('supprime tous les facteurs du membre, trace l\'action et rend le nombre supprimé', async () => {
    const tenantId = makeTenant();
    const admin = makeUser(tenantId, 'admin');
    const membre = makeUser(tenantId, 'user');

    const res = await reset(admin.token, membre.userId);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ success: true, removed: 2 });
    expect(listFactors).toHaveBeenCalledWith({ userId: membre.userId });
    expect(deleteFactor).toHaveBeenCalledWith({ id: 'f-totp', userId: membre.userId });
    expect(deleteFactor).toHaveBeenCalledWith({ id: 'f-pending', userId: membre.userId });
    expect(traceOf(tenantId)).toBeTruthy();
  });

  it('exige confirm: true dans le corps', async () => {
    const tenantId = makeTenant();
    const admin = makeUser(tenantId, 'admin');
    const membre = makeUser(tenantId, 'user');

    for (const body of [{}, { confirm: 'true' }, { confirm: false }]) {
      const res = await reset(admin.token, membre.userId, body);
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('CONFIRM_REQUIRED');
    }
    expect(deleteFactor).not.toHaveBeenCalled();
  });

  it('refuse de réinitialiser sa propre double authentification', async () => {
    const tenantId = makeTenant();
    const admin = makeUser(tenantId, 'admin');
    const res = await reset(admin.token, admin.userId);
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('MFA_RESET_SELF');
    expect(deleteFactor).not.toHaveBeenCalled();
  });

  it('est réservé aux administrateurs et refuse un membre d\'un autre cabinet', async () => {
    const tenantId = makeTenant();
    const user = makeUser(tenantId, 'user');
    const manager = makeUser(tenantId, 'manager');
    const admin = makeUser(tenantId, 'admin');
    const ailleurs = makeUser(makeTenant(), 'user');

    expect((await reset(user.token, manager.userId)).status).toBe(403);
    expect((await reset(manager.token, user.userId)).status).toBe(403);
    expect((await reset(admin.token, ailleurs.userId)).status).toBe(404);
    expect(deleteFactor).not.toHaveBeenCalled();
  });

  it('refuse un compte qui exerce aussi dans un autre cabinet', async () => {
    const tenantId = makeTenant();
    const autre = makeTenant();
    const admin = makeUser(tenantId, 'admin');
    const membre = makeUser(tenantId, 'user');
    addMembership(membre.userId, autre, 'manager');

    const res = await reset(admin.token, membre.userId);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('MFA_RESET_SHARED_ACCOUNT');
    expect(listFactors).not.toHaveBeenCalled();
    expect(deleteFactor).not.toHaveBeenCalled();
  });

  it('un membre sans facteur : succès, rien supprimé, aucune trace', async () => {
    const tenantId = makeTenant();
    const admin = makeUser(tenantId, 'admin');
    const membre = makeUser(tenantId, 'user');
    listFactors.mockResolvedValue({ data: { factors: [] }, error: null });

    const res = await reset(admin.token, membre.userId);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ success: true, removed: 0, emailSent: false });
    expect(deleteFactor).not.toHaveBeenCalled();
    expect(traceOf(tenantId)).toBeUndefined();
  });

  it('refuse (502) quand les facteurs ne peuvent pas être lus, sans rien supprimer', async () => {
    const tenantId = makeTenant();
    const admin = makeUser(tenantId, 'admin');
    const membre = makeUser(tenantId, 'user');
    listFactors.mockResolvedValue({ data: null, error: { message: 'indisponible' } });

    const res = await reset(admin.token, membre.userId);
    expect(res.status).toBe(502);
    expect(deleteFactor).not.toHaveBeenCalled();
  });

  it('s\'arrête en 502 et dit combien de facteurs ont été supprimés quand une suppression échoue', async () => {
    const tenantId = makeTenant();
    const admin = makeUser(tenantId, 'admin');
    const membre = makeUser(tenantId, 'user');
    deleteFactor
      .mockResolvedValueOnce({ data: { id: 'f-totp' }, error: null })
      .mockResolvedValueOnce({ data: null, error: { message: 'boom' } });

    const res = await reset(admin.token, membre.userId);
    expect(res.status).toBe(502);
    expect(res.body.removed).toBe(1);
    // Une réinitialisation partielle ne se présente jamais comme un succès, et rien n'est tracé.
    expect(traceOf(tenantId)).toBeUndefined();
  });
});
