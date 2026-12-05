// PUT partiel de la bibliothèque d'ouvrages : un champ modifié ne vide pas les autres.
import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';

let app: Express;
beforeAll(async () => { app = await getTestApp(); });

const fiche = (tenantId: string) => ({
  id: 'p1', tenant_id: tenantId, designation: 'Chape fluide', unite: 'm²', prix_unitaire: 20,
  code: 'CH-01', description: 'Chape ciment fluide', notes: 'Devis 2026-11', lot_type: 'Revêtements de sol',
  categorie: 'Sols', date_prix: '2026-11-12', usage_count: 0,
});

describe('PUT /api/price-library/:id partiel', () => {
  it('ne change que le prix et garde code, description, notes, corps de métier, catégorie et date', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId);
    fakeSupabaseAdmin.seed('articles_type', [fiche(tenantId)]);

    const res = await request(app).put('/api/price-library/p1').set(authHeader(token)).send({ prix_unitaire: 25 });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      prix_unitaire: 25, code: 'CH-01', description: 'Chape ciment fluide', notes: 'Devis 2026-11',
      lot_type: 'Revêtements de sol', categorie: 'Sols', date_prix: '2026-11-12',
    });
  });

  it('une chaîne vide envoyée efface bien la valeur', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId);
    fakeSupabaseAdmin.seed('articles_type', [fiche(tenantId)]);

    const res = await request(app).put('/api/price-library/p1').set(authHeader(token)).send({ notes: '' });
    expect(res.status).toBe(200);
    expect(res.body.notes).toBeNull();
    expect(res.body.code).toBe('CH-01');
  });
});
