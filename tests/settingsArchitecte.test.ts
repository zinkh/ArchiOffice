// Nom de l'architecte et numéro d'Ordre : saisis dans Paramètres, relus par le contrat et les documents.
import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';

let app: Express;
beforeAll(async () => { app = await getTestApp(); });

describe('identité de l\'architecte dans les paramètres', () => {
  it('enregistre puis relit le nom et le numéro d\'Ordre', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    fakeSupabaseAdmin.seed('settings', [{ id: crypto.randomUUID(), tenant_id: tenantId, agency_name: 'Agence Exemple' }]);
    const res = await request(app).put('/api/settings').set(authHeader(token)).send({ architectName: 'Dominique Exemple', oaNumber: 'S00000' });
    expect(res.status).toBe(200);
    const lu = await request(app).get('/api/settings').set(authHeader(token));
    expect(lu.body).toMatchObject({ agencyName: 'Agence Exemple', architectName: 'Dominique Exemple', oaNumber: 'S00000' });
  });
});
