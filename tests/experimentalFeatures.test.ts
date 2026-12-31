// Revue de projet : fonction expérimentale, coupée par défaut, activée par le seul superadmin.
import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';
import { enabledFeatures } from '../server/experimentalFeatures';

let app: Express;
const SUPER = 'super-admin@archioffice.test';
const superToken = () => { const token = `super-${crypto.randomUUID()}`; fakeSupabaseAdmin.registerUser(token, { id: crypto.randomUUID(), email: SUPER }); return token; };
const toggle = (tenantId: string, token: string, enabled: unknown, feature = 'project_review') => request(app).put(`/api/admin/tenants/${tenantId}/features/${feature}`).set(authHeader(token)).send({ enabled });
beforeAll(async () => { process.env.SUPER_ADMIN_EMAIL = SUPER; app = await getTestApp(); });

describe('fonctions expérimentales', () => {
  it('coupée par défaut : routes refusées et absente du profil', async () => {
    const tenantId = makeTenant(), { token } = makeUser(tenantId, 'admin');
    for (const path of ['review?phase=APD', 'review/calculations?phase=APD', 'review/site']) {
      const res = await request(app).get(`/api/projects/p/${path}`).set(authHeader(token));
      expect(res.status, path).toBe(403); expect(res.body.code).toBe('FEATURE_DISABLED');
    }
    expect((await request(app).post('/api/projects/p/review').set(authHeader(token)).send({ phase: 'APD' })).status).toBe(403);
    expect((await request(app).get('/api/me').set(authHeader(token))).body.experimentalFeatures).toEqual([]);
  });
  it('le superadmin l’active pour un cabinet, puis la coupe, et le journal le note', async () => {
    const a = makeTenant(), b = makeTenant(), admin = makeUser(a, 'admin'), other = makeUser(b, 'admin'), token = superToken();
    expect((await toggle(a, token, true)).body).toEqual({ experimental_features: ['project_review'] });
    await toggle(a, token, true); expect(await enabledFeatures(fakeSupabaseAdmin, a)).toEqual(['project_review']);
    expect((await request(app).get('/api/me').set(authHeader(admin.token))).body.experimentalFeatures).toEqual(['project_review']);
    expect((await request(app).get('/api/projects/p/review?phase=APD').set(authHeader(admin.token))).status).not.toBe(403);
    expect((await request(app).get('/api/projects/p/review?phase=APD').set(authHeader(other.token))).status).toBe(403);
    expect((await request(app).get(`/api/admin/tenants/${a}`).set(authHeader(token))).body.experimental_features).toEqual(['project_review']);
    expect(fakeSupabaseAdmin.getTable('admin_audit_log').filter(l => l.target_tenant_id === a && l.action === 'tenant.feature_changed')).toHaveLength(2);
    expect((await toggle(a, token, false)).body).toEqual({ experimental_features: [] });
    expect((await request(app).get('/api/projects/p/review?phase=APD').set(authHeader(admin.token))).status).toBe(403);
  });
  it('refuse un administrateur de cabinet, une fonction inconnue et une valeur illisible', async () => {
    const tenantId = makeTenant(), { token } = makeUser(tenantId, 'admin'), root = superToken();
    expect((await toggle(tenantId, token, true)).status).toBe(403);
    expect((await toggle(tenantId, root, true, 'autre')).status).toBe(400);
    expect((await toggle(tenantId, root, 'oui')).status).toBe(400);
    expect((await toggle(crypto.randomUUID(), root, true)).status).toBe(404);
    expect(await enabledFeatures(fakeSupabaseAdmin, tenantId)).toEqual([]);
  });
  it('reste coupée quand la colonne manque ou que la base ne répond pas', async () => {
    const db = (result: any) => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: result }) }) }) });
    expect(await enabledFeatures(db(async () => ({ data: null, error: { message: 'column does not exist' } })), 't')).toEqual([]);
    expect(await enabledFeatures(db(async () => { throw new Error('panne'); }), 't')).toEqual([]);
    expect(await enabledFeatures(db(async () => ({ data: { experimental_features: ['project_review', 'ancienne'] }, error: null })), 't')).toEqual(['project_review']);
  });
});
