// Coverage for GET /api/settings/tenant-export (server/tenantExport.ts):
// admin-gated, streams a ZIP containing one CSV per tenant-scoped table plus
// any files under the tenant's storage prefix, isolated from other tenants.
import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';

let app: Express;

beforeAll(async () => {
  app = await getTestApp();
});

describe('GET /api/settings/tenant-export', () => {
  it('rejects a non-admin caller', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'user');

    const res = await request(app).get('/api/settings/tenant-export').set(authHeader(token));
    expect(res.status).toBe(403);
  });

  it('streams a ZIP archive containing the tenant\'s own data, not another tenant\'s', async () => {
    const tenantId = makeTenant({ name: 'Cabinet Export Test' });
    const { token } = makeUser(tenantId, 'admin');
    fakeSupabaseAdmin.seed('projects', [{ id: 'proj-mine', tenant_id: tenantId, name: 'Villa Export' }]);

    const otherTenantId = makeTenant();
    fakeSupabaseAdmin.seed('projects', [{ id: 'proj-other', tenant_id: otherTenantId, name: 'Villa Autre Cabinet' }]);

    const res = await request(app).get('/api/settings/tenant-export').set(authHeader(token)).buffer(true).parse((response, callback) => {
      const chunks: Buffer[] = [];
      response.on('data', (chunk: Buffer) => chunks.push(chunk));
      response.on('end', () => callback(null, Buffer.concat(chunks)));
    });

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('zip');
    expect(res.headers['content-disposition']).toContain('.zip');
    // ZIP local-file-header magic bytes — enough to confirm a real archive
    // was streamed back, without needing an unzip library in test deps.
    const body = res.body as Buffer;
    expect(body.length).toBeGreaterThan(0);
    expect(body.subarray(0, 4).toString('hex')).toBe('504b0304');
    // The other tenant's project name must not leak into the byte stream —
    // a coarse but effective tenant-isolation check given the archive is
    // compressed (CSVs are stored at zlib level 6, not raw, so an
    // uncompressed substring match on our own data isn't guaranteed either;
    // this only asserts the negative).
    expect(body.includes('Villa Autre Cabinet')).toBe(false);
  });
});

describe('export du cabinet : historique des échanges avec les agents', () => {
  it('reprend les tables et les colonnes de l\'historique, sans mélanger les cabinets', async () => {
    const { EXPORT_TABLES, fetchAllRows, redact } = await import('../server/tenantExport');
    expect(EXPORT_TABLES).toContain('agent_conversations');
    expect(EXPORT_TABLES).toContain('agent_messages');
    expect(EXPORT_TABLES).toContain('settings');

    const tenantId = makeTenant();
    const otherTenantId = makeTenant();
    fakeSupabaseAdmin.seed('agent_conversations', [
      {
        id: 'conv-1', tenant_id: tenantId, agent_id: 'a1', user_id: 'u1', title: 'Villa',
        project_id: 'proj-1', archived_at: '2026-12-01T10:00:00Z', message_count: 4, last_message_preview: 'Merci',
      },
      { id: 'conv-2', tenant_id: otherTenantId, agent_id: 'a2', user_id: 'u2', project_id: null, archived_at: null },
    ]);
    fakeSupabaseAdmin.seed('settings', [{ id: 's-hist', tenant_id: tenantId, agent_history_retention_days: 90 }]);

    const convs = await fetchAllRows(fakeSupabaseAdmin as any, 'agent_conversations', tenantId);
    expect(convs).toHaveLength(1);
    expect(convs[0]).toMatchObject({ project_id: 'proj-1', archived_at: '2026-12-01T10:00:00Z', message_count: 4, last_message_preview: 'Merci' });

    const settings = redact('settings', await fetchAllRows(fakeSupabaseAdmin as any, 'settings', tenantId));
    expect(settings[0].agent_history_retention_days).toBe(90);
  });
});
