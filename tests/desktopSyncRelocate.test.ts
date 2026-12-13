// Déplacement depuis le bureau (PATCH /nodes/doc:<id>) d'un document stocké chez le fournisseur externe :
// le fichier suit chez le fournisseur, un refus laisse tout en place.
// Docs : docs/desktop-sync-contract.md, section « Dossiers libres ».
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { fakeSupabaseAdmin, getTestApp, connectExternalStorage } from './testServer';
import { memoryDrive } from '../server/externalStorage/memoryProvider';
import {
  makeDriveTenant as makeTenant, API, makeActor, seedDocument, seedProject, sha256, type Actor,
} from './desktopSyncSupport';

let app: Express;
let tempDir: string;

beforeAll(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'archioffice-desktop-relocate-'));
  process.env.DESKTOP_UPLOAD_DIR = tempDir;
  app = await getTestApp();
  fakeSupabaseAdmin.seed('desktop_sync_state', [{ key: 'floor_seq', value: 0 }]);
});
afterAll(() => {
  delete process.env.DESKTOP_UPLOAD_DIR;
  fs.rmSync(tempDir, { recursive: true, force: true });
});
beforeEach(() => { memoryDrive.reset(); });

const patch = (actor: Actor, p: string, body: object) => request(app).patch(`${API}${p}`).set(actor.headers).send(body);
const docRow = (tenantId: string, id: string) =>
  fakeSupabaseAdmin.getTable('documents').find(d => d.id === id && d.tenant_id === tenantId)!;

async function uploadInto(actor: Actor, parentId: string, name: string) {
  const data = Buffer.from('%PDF-1.4 contenu');
  const opened = await request(app).post(`${API}/uploads`).set(actor.headers).send({
    name, size: data.length, sha256: sha256(data), mimeType: 'application/pdf', target: { create: { parentId } },
  });
  expect(opened.status).toBe(201);
  const id = opened.body.uploadId;
  const sent = await request(app).put(`${API}/uploads/${id}`).set(actor.headers)
    .set('Content-Type', 'application/octet-stream').set('Content-Range', `bytes 0-${data.length - 1}/${data.length}`).send(data);
  expect(sent.status).toBe(204);
  const done = await request(app).post(`${API}/uploads/${id}/complete`).set(actor.headers).send({});
  expect(done.status).toBe(200);
  return done.body.node;
}

describe('Déplacement depuis le bureau et fichier chez le fournisseur', () => {
  it('déplace le fichier chez le fournisseur avec le document', async () => {
    const tenantId = makeTenant();
    connectExternalStorage(tenantId);
    const actor = await makeActor(app, tenantId);
    seedProject(tenantId, 'p1');
    const node = await uploadInto(actor, 'phase:p1:PRO', 'Coupe.pdf');
    const id = node.id.replace('doc:', '');
    const before = memoryDrive.livePaths();
    expect(before.some(p => p.includes('/PRO/') && p.endsWith('Coupe.pdf'))).toBe(true);

    const res = await patch(actor, `/nodes/${node.id}`, { parentId: 'phase:p1:DCE', baseVersion: node.version });
    expect(res.status).toBe(200);
    expect(docRow(tenantId, id)).toMatchObject({ phase: 'DCE' });
    const after = memoryDrive.livePaths();
    expect(after.some(p => p.includes('/DCE/') && p.endsWith('Coupe.pdf'))).toBe(true);
    expect(after.some(p => p.includes('/PRO/') && p.endsWith('Coupe.pdf'))).toBe(false);
  });

  it('laisse le document et le fichier en place quand le fournisseur refuse', async () => {
    const tenantId = makeTenant();
    connectExternalStorage(tenantId);
    const actor = await makeActor(app, tenantId);
    seedProject(tenantId, 'p1');
    const node = await uploadInto(actor, 'phase:p1:PRO', 'Coupe.pdf');
    const id = node.id.replace('doc:', '');
    const before = memoryDrive.livePaths();

    memoryDrive.failNextMoveWith(new Error('drive injoignable'));
    const res = await patch(actor, `/nodes/${node.id}`, { parentId: 'phase:p1:DCE', baseVersion: node.version });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(JSON.stringify(res.body)).toContain('STORAGE_MOVE_FAILED');
    expect(docRow(tenantId, id)).toMatchObject({ phase: 'PRO' });
    expect(memoryDrive.livePaths()).toEqual(before);
  });

  it('ne touche pas au fournisseur pour un document sans fichier externe', async () => {
    const tenantId = makeTenant();
    connectExternalStorage(tenantId);
    const actor = await makeActor(app, tenantId);
    seedProject(tenantId, 'p1');
    seedDocument(tenantId, { id: 'd1', project_id: 'p1', phase: 'PRO', name: 'Notice.pdf' });
    const res = await patch(actor, '/nodes/doc:d1', { parentId: 'phase:p1:DCE', baseVersion: 1 });
    expect(res.status).toBe(200);
    expect(docRow(tenantId, 'd1')).toMatchObject({ phase: 'DCE' });
    expect(memoryDrive.moveCalls).toBe(0);
  });

  it('renomme le fichier chez le fournisseur avec le document', async () => {
    const tenantId = makeTenant();
    connectExternalStorage(tenantId);
    const actor = await makeActor(app, tenantId);
    seedProject(tenantId, 'p1');
    const node = await uploadInto(actor, 'phase:p1:PRO', 'Coupe.pdf');
    const id = node.id.replace('doc:', '');

    const res = await patch(actor, `/nodes/${node.id}`, { name: 'Coupe B.pdf', baseVersion: node.version });
    expect(res.status).toBe(200);
    expect(docRow(tenantId, id)).toMatchObject({ name: 'Coupe B.pdf' });
    const live = memoryDrive.livePaths();
    expect(live.some(p => p.endsWith('/PRO/Coupe B.pdf'))).toBe(true);
    expect(live.some(p => p.endsWith('/Coupe.pdf'))).toBe(false);
    expect(String(docRow(tenantId, id).file_url)).toContain('Coupe%20B.pdf');
  });

  it('garde l\'ancien nom quand le fournisseur refuse le renommage', async () => {
    const tenantId = makeTenant();
    connectExternalStorage(tenantId);
    const actor = await makeActor(app, tenantId);
    seedProject(tenantId, 'p1');
    const node = await uploadInto(actor, 'phase:p1:PRO', 'Coupe.pdf');
    const id = node.id.replace('doc:', '');
    const before = memoryDrive.livePaths();

    memoryDrive.failNextMoveWith(new Error('drive injoignable'));
    const res = await patch(actor, `/nodes/${node.id}`, { name: 'Coupe B.pdf', baseVersion: node.version });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(docRow(tenantId, id)).toMatchObject({ name: 'Coupe.pdf' });
    expect(memoryDrive.livePaths()).toEqual(before);
  });
});
