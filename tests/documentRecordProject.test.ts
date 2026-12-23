// Pièces jointes d'une fiche de l'affaire (permis, visa, OS...) : affaire et phase déduites, lien avec la fiche gardé.
import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { RECORD_PHASES } from '../server/documentRecordProject';
import { ATTACHABLE_RESOURCE_TYPES } from '../server/routes/documents';
import { DOCUMENT_PHASES } from '../src/lib/gedFolders';
import { authHeader, fakeSupabaseAdmin, getTestApp, makeTenant, makeUser } from './testServer';

let app: Express;
beforeAll(async () => { app = await getTestApp(); });

function seed() {
  const tenantId = makeTenant({});
  const { token } = makeUser(tenantId, 'admin');
  const projectId = crypto.randomUUID(), autreId = crypto.randomUUID();
  fakeSupabaseAdmin.seed('projects', [{ id: projectId, tenant_id: tenantId, name: 'GOGI' }, { id: autreId, tenant_id: tenantId, name: 'SELIA' }]);
  const fiche = (table: string, champs: Record<string, unknown> = { project_id: projectId }) => {
    const id = crypto.randomUUID();
    fakeSupabaseAdmin.seed(table, [{ id, tenant_id: tenantId, ...champs }]);
    return id;
  };
  const deposer = async (resourceType: string, resourceId: string, champs: Record<string, string> = {}) => {
    const req = request(app).post('/api/documents').set(authHeader(token)).field('resource_type', resourceType).field('resource_id', resourceId).field('name', 'piece.pdf');
    for (const [k, v] of Object.entries(champs)) req.field(k, v);
    return req.attach('file', Buffer.from('%PDF-1.4'), { filename: 'piece.pdf', contentType: 'application/pdf' });
  };
  const ligne = (id: string) => fakeSupabaseAdmin.getTable('documents').find((d: any) => d.id === id) as any;
  const deplacer = (id: string, champs: Record<string, string>) => request(app).put(`/api/documents/${id}`).set(authHeader(token)).send({ name: 'piece.pdf', category: 'Autre', ...champs });
  return { tenantId, token, projectId, autreId, fiche, deposer, ligne, deplacer };
}

describe('affaire et phase déduites de la fiche', () => {
  it('chaque règle vise un type de fiche et une phase connus', () => {
    for (const [type, phase] of Object.entries(RECORD_PHASES)) {
      expect(ATTACHABLE_RESOURCE_TYPES).toContain(type);
      expect(DOCUMENT_PHASES).toContain(phase);
    }
  });

  it.each(Object.entries(RECORD_PHASES))('%s : rangé en %s, toujours sur sa fiche', async (type, phase) => {
    const { projectId, fiche, deposer, ligne } = seed();
    const id = fiche(type);
    const res = await deposer(type, id);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ project_id: projectId, phase });
    expect(ligne(res.body.id)).toMatchObject({ project_id: projectId, phase, resource_type: type, resource_id: id });
  });

  it('une réunion sans affaire (visite d’un devis) et un devis restent à classer', async () => {
    const { fiche, deposer } = seed();
    for (const type of ['meetings', 'proposals']) {
      const res = await deposer(type, fiche(type, { project_id: null }));
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ project_id: null, phase: null });
    }
  });

  it('un lien web posé sur un permis suit la même règle', async () => {
    const { token, projectId, fiche, ligne } = seed();
    const res = await request(app).post('/api/documents/link').set(authHeader(token)).send({ resource_type: 'permits', resource_id: fiche('permits'), url: 'https://exemple.fr' });
    expect(res.status).toBe(201);
    expect(ligne(res.body.id)).toMatchObject({ project_id: projectId, phase: 'PC', resource_type: 'permits' });
  });
});

describe('lien avec la fiche lors d’un déplacement dans la GED', () => {
  it('gardé quand seule la phase change', async () => {
    const { projectId, fiche, deposer, ligne, deplacer } = seed();
    const permis = fiche('permits');
    const { id } = (await deposer('permits', permis)).body;
    expect((await deplacer(id, { phase: 'APD', project_id: projectId })).status).toBe(200);
    expect(ligne(id)).toMatchObject({ phase: 'APD', project_id: projectId, resource_type: 'permits', resource_id: permis });
  });

  it('gardé quand une ancienne pièce de « À classer » rejoint l’affaire de sa fiche', async () => {
    const { tenantId, projectId, fiche, ligne, deplacer } = seed();
    const permis = fiche('permits'), id = crypto.randomUUID();
    fakeSupabaseAdmin.seed('documents', [{ id, tenant_id: tenantId, project_id: null, resource_type: 'permits', resource_id: permis, name: 'cerfa.pdf', category: 'CERFA', file_url: 'x' }]);
    expect((await deplacer(id, { phase: 'PC', project_id: projectId })).status).toBe(200);
    expect(ligne(id)).toMatchObject({ project_id: projectId, resource_type: 'permits', resource_id: permis });
  });

  it('retiré quand la pièce part dans une autre affaire', async () => {
    const { autreId, fiche, deposer, ligne, deplacer } = seed();
    const { id } = (await deposer('permits', fiche('permits'))).body;
    expect((await deplacer(id, { phase: 'PC', project_id: autreId })).status).toBe(200);
    expect(ligne(id)).toMatchObject({ project_id: autreId, resource_type: 'projects', resource_id: autreId });
  });
});
