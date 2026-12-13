// Cache des adhésions (server/tenantMemberships.ts) et mémorisation du schéma des missions
// (server/agentMissionSettings.ts) : ils existent pour réduire les requêtes API Supabase
// (journaux facturés), sans jamais servir un droit périmé après une écriture faite par ce processus.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeSupabaseAdmin, makeTenant, makeUser, addMembership as seedMembership } from './testServer';
import {
  addMembership, findMembership, invalidateMembershipCache, listMemberships, membershipCacheTtlMs,
  removeMembership, updateMembership,
} from '../server/tenantMemberships';
import { isAgentMissionSchemaReady } from '../server/agentMissionSettings';

afterEach(() => {
  vi.unstubAllEnvs();
  invalidateMembershipCache();
});

const roleRow = (userId: string, tenantId: string) =>
  fakeSupabaseAdmin.getTable('tenant_memberships').find(r => r.user_id === userId && r.tenant_id === tenantId)!;

describe('délai du cache des adhésions', () => {
  it('vaut 0 sous Vitest, sauf demande explicite', () => {
    expect(membershipCacheTtlMs()).toBe(0);
    vi.stubEnv('MEMBERSHIP_CACHE_TTL_MS', '45000');
    expect(membershipCacheTtlMs()).toBe(45000);
    vi.stubEnv('MEMBERSHIP_CACHE_TTL_MS', 'abc');
    expect(membershipCacheTtlMs()).toBe(0);
    vi.stubEnv('MEMBERSHIP_CACHE_TTL_MS', '-5');
    expect(membershipCacheTtlMs()).toBe(0);
  });
});

describe('cache des adhésions actif', () => {
  it('sans cache, un changement de rôle est vu tout de suite', async () => {
    const tenant = makeTenant();
    const { userId } = makeUser(tenant, 'admin');
    expect((await findMembership(fakeSupabaseAdmin, userId, tenant))?.systemRole).toBe('admin');
    roleRow(userId, tenant).system_role = 'user';
    expect((await findMembership(fakeSupabaseAdmin, userId, tenant))?.systemRole).toBe('user');
  });

  it('sert la lecture mémorisée tant que rien n\'a été écrit par ce processus', async () => {
    vi.stubEnv('MEMBERSHIP_CACHE_TTL_MS', '30000');
    const tenant = makeTenant();
    const { userId } = makeUser(tenant, 'admin');
    expect((await findMembership(fakeSupabaseAdmin, userId, tenant))?.systemRole).toBe('admin');
    roleRow(userId, tenant).system_role = 'user'; // écriture « extérieure » (autre instance)
    expect((await findMembership(fakeSupabaseAdmin, userId, tenant))?.systemRole).toBe('admin');
    invalidateMembershipCache(userId);
    expect((await findMembership(fakeSupabaseAdmin, userId, tenant))?.systemRole).toBe('user');
  });

  it('expire au bout du délai', async () => {
    vi.useFakeTimers();
    try {
      vi.stubEnv('MEMBERSHIP_CACHE_TTL_MS', '30000');
      const tenant = makeTenant();
      const { userId } = makeUser(tenant, 'admin');
      await listMemberships(fakeSupabaseAdmin, userId);
      roleRow(userId, tenant).system_role = 'user';
      vi.setSystemTime(Date.now() + 29_000);
      expect((await listMemberships(fakeSupabaseAdmin, userId))[0].systemRole).toBe('admin');
      vi.setSystemTime(Date.now() + 2_000);
      expect((await listMemberships(fakeSupabaseAdmin, userId))[0].systemRole).toBe('user');
    } finally {
      vi.useRealTimers();
    }
  });

  it('updateMembership vide le cache : un rôle retiré est refusé aussitôt', async () => {
    vi.stubEnv('MEMBERSHIP_CACHE_TTL_MS', '30000');
    const tenant = makeTenant();
    const { userId } = makeUser(tenant, 'admin');
    expect((await findMembership(fakeSupabaseAdmin, userId, tenant))?.systemRole).toBe('admin');
    await updateMembership(fakeSupabaseAdmin, { userId, tenantId: tenant, systemRole: 'user' });
    expect((await findMembership(fakeSupabaseAdmin, userId, tenant))?.systemRole).toBe('user');
  });

  it('removeMembership vide le cache : un membre révoqué perd son cabinet aussitôt', async () => {
    vi.stubEnv('MEMBERSHIP_CACHE_TTL_MS', '30000');
    const tenant = makeTenant();
    const { userId } = makeUser(tenant, 'user');
    expect(await findMembership(fakeSupabaseAdmin, userId, tenant)).not.toBeNull();
    await removeMembership(fakeSupabaseAdmin, userId, tenant);
    expect(await findMembership(fakeSupabaseAdmin, userId, tenant)).toBeNull();
  });

  it('addMembership est visible aussitôt, et une liste vide n\'est jamais mémorisée', async () => {
    vi.stubEnv('MEMBERSHIP_CACHE_TTL_MS', '30000');
    const tenant = makeTenant();
    const userId = `user-sans-cabinet-${Math.random().toString(36).slice(2)}`;
    expect(await listMemberships(fakeSupabaseAdmin, userId)).toEqual([]);
    // Rattachement fait par un autre processus : jamais bloqué par un « aucun cabinet » périmé.
    seedMembership(userId, tenant, 'user', { is_default: true });
    expect((await listMemberships(fakeSupabaseAdmin, userId)).map(m => m.tenantId)).toEqual([tenant]);

    const autre = makeTenant();
    await addMembership(fakeSupabaseAdmin, { userId, tenantId: autre, systemRole: 'admin' });
    expect((await listMemberships(fakeSupabaseAdmin, userId)).map(m => m.tenantId).sort()).toEqual([tenant, autre].sort());
  });

  it('rend des copies : modifier le résultat ne corrompt pas le cache', async () => {
    vi.stubEnv('MEMBERSHIP_CACHE_TTL_MS', '30000');
    const tenant = makeTenant();
    const { userId } = makeUser(tenant, 'user');
    const first = await listMemberships(fakeSupabaseAdmin, userId);
    first[0].systemRole = 'admin';
    first.push({ tenantId: 'intrus', role: null, systemRole: 'admin', managerId: null, isDefault: false });
    const second = await listMemberships(fakeSupabaseAdmin, userId);
    expect(second).toHaveLength(1);
    expect(second[0].systemRole).toBe('user');
  });

  it('ne partage jamais le cache entre deux clients de base de données', async () => {
    vi.stubEnv('MEMBERSHIP_CACHE_TTL_MS', '30000');
    const tenant = makeTenant();
    const { userId } = makeUser(tenant, 'user');
    await listMemberships(fakeSupabaseAdmin, userId);
    const autreClient = { from: () => { throw new Error('autre client interrogé'); } };
    await expect(listMemberships(autreClient, userId)).rejects.toThrow('autre client interrogé');
  });
});

describe('schéma des missions : mémorisé une fois complet', () => {
  const clientAvecCompteur = (erreurs: Record<string, boolean>) => {
    const appels: string[] = [];
    const db = {
      from(table: string) {
        appels.push(table);
        const result = { data: [], error: erreurs[table] ? { message: 'absent' } : null };
        return { select: () => ({ limit: async () => result }) };
      },
    };
    return { db, appels };
  };

  it('ne refait aucune requête une fois le schéma vu complet', async () => {
    const { db, appels } = clientAvecCompteur({});
    expect(await isAgentMissionSchemaReady(db)).toBe(true);
    expect(appels).toHaveLength(3);
    expect(await isAgentMissionSchemaReady(db)).toBe(true);
    expect(await isAgentMissionSchemaReady(db)).toBe(true);
    expect(appels).toHaveLength(3);
  });

  it('ne mémorise jamais un schéma incomplet : le worker attend la migration', async () => {
    const erreurs: Record<string, boolean> = { agent_mission_events: true };
    const { db, appels } = clientAvecCompteur(erreurs);
    expect(await isAgentMissionSchemaReady(db)).toBe(false);
    expect(await isAgentMissionSchemaReady(db)).toBe(false);
    expect(appels).toHaveLength(6);
    erreurs.agent_mission_events = false; // migration jouée entre-temps
    expect(await isAgentMissionSchemaReady(db)).toBe(true);
  });
});
