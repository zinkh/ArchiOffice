// Dossiers restreints de la GED : un agent ne les lit jamais (contexte de conversation, recherche documentaire,
// citation d'une source, alertes). Les agents n'ont pas de rôle : aucune exception, même pour la direction.
import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';
import { FakeSupabaseAdmin } from './fakeSupabaseAdmin';
import { retrieveRag } from '../server/rag/retrieval';
import { buildAgentContext } from '../packages/archioffice-agents/src/server/context';
import { restrictedFolderIdsOfTenant, withoutRestrictedDocs } from '../packages/archioffice-agents/src/server/restrictedFolders';

let app: Express;
beforeAll(async () => { app = await getTestApp(); });

const folders = (tenant: string) => [
  { id: `${tenant}-open`, tenant_id: tenant, project_id: 'p1', phase: 'PRO', parent_id: null, name: 'Plans', restricted: false },
  { id: `${tenant}-priv`, tenant_id: tenant, project_id: 'p1', phase: 'PRO', parent_id: null, name: 'Honoraires', restricted: true },
  { id: `${tenant}-priv-sub`, tenant_id: tenant, project_id: 'p1', phase: 'PRO', parent_id: `${tenant}-priv`, name: 'Sous', restricted: false },
];

describe('dossiers restreints : côté agents', () => {
  it('le contexte d\'un agent n\'inclut ni le dossier restreint ni ses sous-dossiers', async () => {
    const db = new FakeSupabaseAdmin();
    db.seed('tenants', [{ id: 't1', name: 'AAZS' }]);
    db.seed('profiles', [{ id: 'u1', name: 'Khaldoun' }]);
    db.seed('document_folders', folders('t1'));
    db.seed('documents', [
      { id: 'd-ok', tenant_id: 't1', name: 'Plan.pdf', folder_id: 't1-open', uploaded_at: '2026-01-02' },
      { id: 'd-root', tenant_id: 't1', name: 'Racine.pdf', folder_id: null, uploaded_at: '2026-01-03' },
      { id: 'd-priv', tenant_id: 't1', name: 'Contrat privé.pdf', folder_id: 't1-priv', uploaded_at: '2026-01-04' },
      { id: 'd-sub', tenant_id: 't1', name: 'Sous privé.pdf', folder_id: 't1-priv-sub', uploaded_at: '2026-01-05' },
    ]);
    const ctx = await buildAgentContext(db as any, 't1', 'u1', 'agent-1', ['documents']);
    expect(ctx.recentDocuments.map((d: any) => d.id).sort()).toEqual(['d-ok', 'd-root']);
    const attached = await buildAgentContext(db as any, 't1', 'u1', 'agent-1', [], ['d-priv', 'd-ok']);
    expect(attached.recentDocuments.map((d: any) => d.id)).toEqual(['d-ok']);
  });

  it('une instance sans la migration ne restreint rien et ne plante pas', async () => {
    const db = new FakeSupabaseAdmin();
    expect((await restrictedFolderIdsOfTenant(db as any, 'tx')).size).toBe(0);
    expect(withoutRestrictedDocs([{ folder_id: 'a' }, { folder_id: null }], new Set())).toHaveLength(2);
  });

  it('la recherche documentaire écarte les passages d\'un dossier restreint', async () => {
    const tenant = makeTenant({ rag_external_embeddings_enabled: false });
    fakeSupabaseAdmin.seed('document_folders', folders(tenant));
    fakeSupabaseAdmin.seed('documents', [
      { id: `${tenant}-a`, tenant_id: tenant, name: 'Plan', folder_id: `${tenant}-open` },
      { id: `${tenant}-b`, tenant_id: tenant, name: 'Honoraires', folder_id: `${tenant}-priv-sub` },
    ]);
    const orig = (fakeSupabaseAdmin as any).rpc;
    (fakeSupabaseAdmin as any).rpc = async () => ({
      data: [
        { document_id: `${tenant}-a`, document_name: 'Plan', document_version: 1, chunk_id: 'c1', ordinal: 0, content: 'visible', score: 1 },
        { document_id: `${tenant}-b`, document_name: 'Honoraires', document_version: 1, chunk_id: 'c2', ordinal: 0, content: 'secret', score: 1 },
      ], error: null,
    });
    try {
      const found = await retrieveRag(fakeSupabaseAdmin, { tenantId: tenant, query: 'honoraires' });
      expect(found.results.map(r => r.chunk_id)).toEqual(['c1']);
    } finally { (fakeSupabaseAdmin as any).rpc = orig; }
  });

  it('une citation vers un dossier restreint est introuvable, même pour la direction', async () => {
    const tenant = makeTenant();
    const { token } = makeUser(tenant, 'admin');
    fakeSupabaseAdmin.seed('document_folders', folders(tenant));
    const cid = crypto.randomUUID(), rid = crypto.randomUUID();
    fakeSupabaseAdmin.seed('documents', [{ id: `${tenant}-b`, tenant_id: tenant, name: 'Honoraires', version: 1, resource_type: 'projects', folder_id: `${tenant}-priv` }]);
    fakeSupabaseAdmin.seed('rag_documents', [{ id: rid, tenant_id: tenant, document_id: `${tenant}-b`, indexed_version: 1, status: 'indexed' }]);
    fakeSupabaseAdmin.seed('rag_chunks', [{ id: cid, tenant_id: tenant, rag_document_id: rid, ordinal: 0, content: 'secret' }]);
    expect((await request(app).get('/api/rag/source/' + cid).set(authHeader(token))).status).toBe(404);
  });
});
