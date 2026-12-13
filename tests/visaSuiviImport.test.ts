// Import du tableau « Suivi VISA » : aperçu sans écriture, regroupement par date de réception,
// politique des lignes sans date, idempotence d'un second import et étanchéité entre cabinets.
import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';

let app: Express;
beforeAll(async () => { app = await getTestApp(); });

const url = (p: string, etape: 'preview' | 'commit') => `/api/projects/${p}/visa-suivi/import/${etape}`;

function monter() {
  const tenantId = makeTenant();
  const { token } = makeUser(tenantId);
  const projectId = `p-${tenantId}`;
  fakeSupabaseAdmin.seed('projects', [{ id: projectId, tenant_id: tenantId }]);
  fakeSupabaseAdmin.seed('project_lots', [
    { id: `l5-${tenantId}`, tenant_id: tenantId, project_id: projectId, lot_number: '05', lot_title: 'Couverture' },
    { id: `l6-${tenantId}`, tenant_id: tenantId, project_id: projectId, lot_number: '06', lot_title: 'Menuiseries' },
  ]);
  fakeSupabaseAdmin.seed('contacts', [{ id: `c-${tenantId}`, tenant_id: tenantId, company_name: 'Toitures Martin' }]);
  return { tenantId, token, projectId, contactId: `c-${tenantId}`, lot5: `l5-${tenantId}` };
}

const l = (ligne: number, extra: Record<string, unknown> = {}) => ({
  ligne, type: 'plan', designation: `Plan ${ligne}`, emetteur: 'Martin', indice: 'A',
  date_reception: '2025-10-07', nb_exemplaires: 2, etat: 'V', observations: null, drapeaux: [], ...extra,
});

const feuille = (extra: Record<string, unknown> = {}) => ({
  nom: '05', numeros_lot: ['05'], titre_lot: 'Couverture', entreprise: 'Toitures Martin', date_emission: null,
  lignes: [l(10), l(11), l(12, { date_reception: '2025-11-03' }), l(13, { date_reception: null, drapeaux: ['sans_date'] })],
  a_fournir: [{ ligne: 30, designation: 'Note de calcul charpente' }],
  observations_feuille: [], intertitres_ignores: 0, ...extra,
});

describe('Import Suivi VISA', () => {
  it("l'aperçu n'écrit rien et annonce les fiches par date, les lignes sans date à valider", async () => {
    const m = monter();
    const r = await request(app).post(url(m.projectId, 'preview')).set(authHeader(m.token)).send({ feuilles: [feuille()] });
    expect(r.status).toBe(200);
    const f = r.body.feuilles[0];
    expect(f.prete).toBe(true);
    expect(f.lot.lot_id).toBe(m.lot5);
    expect(f.entreprise.contact_id).toBe(m.contactId);
    expect(f.fiches.map((x: any) => [x.date, x.nb_lignes])).toEqual([['2025-10-07', 2], ['2025-11-03', 1], [null, 1]]);
    expect(f.a_valider.map((x: any) => x.ligne)).toEqual([13]);
    expect(fakeSupabaseAdmin.getTable('visas').filter(v => v.tenant_id === m.tenantId)).toHaveLength(0);
  });

  it('regroupe en une fiche par date, crée les lignes et les documents à fournir', async () => {
    const m = monter();
    const r = await request(app).post(url(m.projectId, 'commit')).set(authHeader(m.token)).send({ feuilles: [feuille()] });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ fiches_creees: 3, lignes_creees: 4, a_fournir_crees: 1 });
    const fiches = fakeSupabaseAdmin.getTable('visas').filter(v => v.tenant_id === m.tenantId);
    expect(fiches.map(f => f.numero_envoi).sort()).toEqual([1, 2, 3]);
    expect(fiches.every(f => f.contact_id === m.contactId)).toBe(true);
    expect(fakeSupabaseAdmin.getTable('visa_documents').filter(x => x.tenant_id === m.tenantId)).toHaveLength(4);
  });

  it("un second import ne crée aucun doublon et respecte les lignes retouchées", async () => {
    const m = monter();
    const envoyer = () => request(app).post(url(m.projectId, 'commit')).set(authHeader(m.token)).send({ feuilles: [feuille()] });
    await envoyer();
    const ligne = fakeSupabaseAdmin.getTable('visa_documents').find(x => x.tenant_id === m.tenantId)!;
    await fakeSupabaseAdmin.from('visa_documents').update({ etat: 'R' }).eq('id', ligne.id);
    const r = await envoyer();
    expect(r.body).toMatchObject({ fiches_creees: 0, lignes_creees: 0, a_fournir_crees: 0, lignes_deja_importees: 4 });
    expect(fakeSupabaseAdmin.getTable('visas').filter(v => v.tenant_id === m.tenantId)).toHaveLength(3);
    expect(fakeSupabaseAdmin.getTable('visa_documents').find(x => x.id === ligne.id)!.etat).toBe('R');
  });

  it('applique la politique des lignes sans date (précédente, ignorer)', async () => {
    const m = monter();
    const prec = await request(app).post(url(m.projectId, 'preview')).set(authHeader(m.token))
      .send({ feuilles: [feuille({ lignes: [l(1), l(2, { date_reception: null, drapeaux: ['sans_date'] })] })], sans_date: 'precedente' });
    expect(prec.body.feuilles[0].fiches.map((x: any) => [x.date, x.nb_lignes])).toEqual([['2025-10-07', 2]]);
    expect(prec.body.feuilles[0].a_valider[0]).toMatchObject({ ligne: 2, reprise: true, date_retenue: '2025-10-07' });
    const ign = await request(app).post(url(m.projectId, 'preview')).set(authHeader(m.token))
      .send({ feuilles: [feuille({ lignes: [l(1), l(2, { date_reception: null })] })], sans_date: 'ignorer' });
    expect(ign.body.feuilles[0].fiches).toHaveLength(1);
    expect(ign.body.feuilles[0].fiches[0].nb_lignes).toBe(1);
  });

  it('demande un choix quand le lot est introuvable et n’écrit pas cette feuille', async () => {
    const m = monter();
    const sans = feuille({ nom: '99', numeros_lot: ['99'] });
    const r = await request(app).post(url(m.projectId, 'commit')).set(authHeader(m.token)).send({ feuilles: [sans] });
    expect(r.body.fiches_creees).toBe(0);
    expect(r.body.feuilles[0].importee).toBe(false);
    const choisi = await request(app).post(url(m.projectId, 'commit')).set(authHeader(m.token))
      .send({ feuilles: [sans], choix: { '99': { lot_id: m.lot5 } } });
    expect(choisi.body.fiches_creees).toBe(3);
  });

  it("refuse un lot ou un contact d'un autre cabinet et une affaire étrangère", async () => {
    const mien = monter();
    const autre = monter();
    const f = feuille({ nom: '99', numeros_lot: ['99'] });
    const lotEtranger = await request(app).post(url(mien.projectId, 'commit')).set(authHeader(mien.token))
      .send({ feuilles: [f], choix: { '99': { lot_id: autre.lot5, contact_id: autre.contactId } } });
    expect(lotEtranger.body.feuilles[0].importee).toBe(false);
    expect(fakeSupabaseAdmin.getTable('visas').filter(v => v.tenant_id === autre.tenantId)).toHaveLength(0);
    const etrangere = await request(app).post(url(autre.projectId, 'commit')).set(authHeader(mien.token)).send({ feuilles: [feuille()] });
    expect(etrangere.status).toBe(404);
  });

  it('refuse une requête vide ou trop volumineuse', async () => {
    const m = monter();
    expect((await request(app).post(url(m.projectId, 'preview')).set(authHeader(m.token)).send({})).status).toBe(400);
    const trop = Array.from({ length: 81 }, (_, i) => feuille({ nom: `F${i}` }));
    expect((await request(app).post(url(m.projectId, 'preview')).set(authHeader(m.token)).send({ feuilles: trop })).status).toBe(400);
  });
});
