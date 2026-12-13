// Apparence des documents générés : le thème se règle par /api/settings, et le serveur
// n'enregistre jamais que sa version normalisée (voir src/lib/documentTheme.ts).
import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';

let app: Express;

beforeAll(async () => {
  app = await getTestApp();
});

describe('Thème des documents : /api/settings', () => {
  it('enregistre un thème valide et le relit tel quel', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    const theme = { police: 'serif', couleurAccent: '#1F3A5F', logoHauteurMm: 20, styleTableau: 'accent', piedDePageTexte: 'Cabinet X' };

    const ok = await request(app).put('/api/settings').set(authHeader(token)).send({ documentTheme: theme });
    expect(ok.status).toBe(200);
    const lu = await request(app).get('/api/settings').set(authHeader(token));
    expect(lu.body.documentTheme).toEqual(theme);
  });

  it('normalise un thème douteux avant de l’enregistrer', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');

    const ok = await request(app).put('/api/settings').set(authHeader(token)).send({
      documentTheme: { police: 'comic', couleurAccent: 'javascript:alert(1)', logoHauteurMm: 9999, styleTableau: 'fluo', piedDePageTexte: 'A\nB', extra: 'ignoré' },
    });
    expect(ok.status).toBe(200);
    const ligne = fakeSupabaseAdmin.getTable('settings').find((s) => s.tenant_id === tenantId);
    expect(ligne?.document_theme).toEqual({ police: 'sans', couleurAccent: null, logoHauteurMm: 30, styleTableau: 'gris', piedDePageTexte: 'A B' });
  });

  it('rétablit la charte sobre avec null', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    await request(app).put('/api/settings').set(authHeader(token)).send({ documentTheme: { police: 'mono' } });

    const ok = await request(app).put('/api/settings').set(authHeader(token)).send({ documentTheme: null });
    expect(ok.status).toBe(200);
    const ligne = fakeSupabaseAdmin.getTable('settings').find((s) => s.tenant_id === tenantId);
    expect(ligne?.document_theme ?? null).toBeNull();
  });

  it('refuse le réglage à un membre qui n’est pas administrateur', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'user');
    const res = await request(app).put('/api/settings').set(authHeader(token)).send({ documentTheme: { police: 'mono' } });
    expect(res.status).toBeGreaterThanOrEqual(400);
  });
});
