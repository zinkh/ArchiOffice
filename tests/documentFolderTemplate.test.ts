// Modèle de dossiers par phase : normalisation, réglage et application sur une affaire.
import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';
import { normalizeFolderTemplate, templatePaths } from '../src/lib/gedFolderTemplate';

let app: Express;
beforeAll(async () => { app = await getTestApp(); });

function setup(template?: unknown) {
  const tenantId = makeTenant();
  const { token } = makeUser(tenantId);
  fakeSupabaseAdmin.seed('projects', [{ id: `p-${tenantId}`, tenant_id: tenantId, name: 'Villa Martin', client: 'M. Martin', status: 'Planning' }]);
  if (template !== undefined) fakeSupabaseAdmin.seed('settings', [{ tenant_id: tenantId, id: tenantId, ged_folder_template: template }]);
  const projectId = `p-${tenantId}`;
  const apply = (body: object = {}) => request(app).post(`/api/projects/${projectId}/document-folders/apply-template`).set(authHeader(token)).send(body);
  const folders = () => fakeSupabaseAdmin.getTable('document_folders').filter((f: any) => f.tenant_id === tenantId);
  return { tenantId, projectId, apply, folders };
}

describe('Modèle de dossiers (logique pure)', () => {
  it('nettoie phases, noms, profondeur et doublons', () => {
    const t = normalizeFolderTemplate({ PRO: ['Plans', 'plans', 'A/B/C/D', 'x:y', '  Notes  '], XYZ: ['Z'], DCE: 'non' });
    expect(t).toEqual({ PRO: ['Plans', 'Notes'] });
  });
  it('ajoute les parents implicites avant les enfants', () => {
    expect(templatePaths({ PRO: ['Plans/Structure'] }, 'PRO')).toEqual([['Plans'], ['Plans', 'Structure']]);
  });
});

describe('POST /api/projects/:id/document-folders/apply-template', () => {
  it('crée les dossiers manquants, parents d\'abord, puis ne duplique rien', async () => {
    const { apply, folders } = setup({ PRO: ['Plans/Structure', 'Pièces écrites'], DCE: ['Marchés'] });
    const first = await apply();
    expect(first.status).toBe(200);
    expect(first.body.created).toBe(4);
    const structure = folders().find((f: any) => f.name === 'Structure')!;
    expect(structure.parent_id).toBe(folders().find((f: any) => f.name === 'Plans')!.id);
    const second = await apply();
    expect(second.body.created).toBe(0);
    expect(folders()).toHaveLength(4);
  });

  it('se limite à la phase demandée', async () => {
    const { apply, folders } = setup({ PRO: ['Plans'], DCE: ['Marchés'] });
    expect((await apply({ phase: 'DCE' })).body.created).toBe(1);
    expect(folders().map((f: any) => f.name)).toEqual(['Marchés']);
  });

  it('répond 409 sans modèle et 404 pour une affaire inconnue', async () => {
    const { apply } = setup();
    const none = await apply();
    expect(none.status).toBe(409);
    expect(none.body.code).toBe('NO_FOLDER_TEMPLATE');
    const { token } = makeUser(makeTenant());
    const unknown = await request(app).post('/api/projects/inconnue/document-folders/apply-template').set(authHeader(token)).send({});
    expect(unknown.status).toBe(404);
  });
});
