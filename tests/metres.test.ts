// Métrés sur plan : pages calées, postes, formes, totaux recalculés, étanchéité entre cabinets,
// confirmations de suppression, conflits d'écriture et instance non migrée.
import { beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';

let app: Express;

beforeAll(async () => {
  app = await getTestApp();
});

const base = (p: string) => `/api/projects/${p}/metres`;
const carre = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }];
const calage = { a: { x: 0, y: 0 }, b: { x: 100, y: 0 }, distanceM: 5 };

function monter() {
  const tenantId = makeTenant();
  const { token } = makeUser(tenantId);
  const projectId = `p-${tenantId}`;
  const planId = `plan-${tenantId}`;
  fakeSupabaseAdmin.seed('projects', [{ id: projectId, tenant_id: tenantId }]);
  fakeSupabaseAdmin.seed('plans', [
    { id: planId, tenant_id: tenantId, project_id: projectId, name: 'RDC', file_url: 'plans/x/rdc.pdf' },
    { id: `img-${tenantId}`, tenant_id: tenantId, project_id: projectId, name: 'Photo', file_url: 'plans/x/photo.jpg' },
  ]);
  return { tenantId, token, projectId, planId };
}

type Ctx = ReturnType<typeof monter>;
const appeler = (c: Ctx, methode: 'get' | 'post' | 'put' | 'delete', chemin: string, corps?: object) => {
  const r = request(app)[methode](`${base(c.projectId)}${chemin}`).set(authHeader(c.token));
  return corps ? r.send(corps) : r;
};

async function preparer(c: Ctx) {
  const page = await appeler(c, 'post', '/pages', { source_type: 'plan', source_id: c.planId, page_number: 1, largeur: 1000, hauteur: 800 });
  await appeler(c, 'put', `/pages/${page.body.id}`, { calage });
  const poste = await appeler(c, 'post', '/postes', { nom: 'Parquet', type: 'surface' });
  return { pageId: page.body.id as string, posteId: poste.body.id as string };
}

describe('métrés : mesure', () => {
  it('cale une page, trace des formes et recalcule le total du poste', async () => {
    const c = monter();
    const { pageId, posteId } = await preparer(c);
    const zone = await appeler(c, 'post', '/formes', { poste_id: posteId, page_id: pageId, points: carre });
    await appeler(c, 'post', '/formes', {
      poste_id: posteId, page_id: pageId, nature: 'deduction',
      points: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 20 }, { x: 0, y: 20 }],
    });
    expect(zone.status).toBe(201);

    const lu = await appeler(c, 'get', '');
    expect(lu.status).toBe(200);
    expect(lu.body.disponible).toBe(true);
    expect(lu.body.pages[0]).toMatchObject({ nom: 'RDC', metres_par_unite: 0.05, source_disponible: true });
    expect(lu.body.postes[0]).toMatchObject({ repere: 'M01', total: 24, unite: 'm²', parPage: { [pageId]: 24 } });
    expect(lu.body.formes.find((f: any) => f.id === zone.body.id)).toMatchObject({ valeur: 25, longueur: 20 });
  });

  it('numérote les postes et refuse une saisie invalide', async () => {
    const c = monter();
    await appeler(c, 'post', '/postes', { nom: 'A', type: 'surface' });
    const second = await appeler(c, 'post', '/postes', { nom: 'B', type: 'comptage' });
    expect(second.body.numero).toBe(2);
    expect((await appeler(c, 'post', '/postes', { nom: '', type: 'surface' })).status).toBe(400);
    expect((await appeler(c, 'post', '/postes', { nom: 'C', type: 'volume' })).status).toBe(400);
    expect((await appeler(c, 'post', '/postes', { nom: 'C', type: 'surface', hauteur: 2 })).status).toBe(400);
    expect((await appeler(c, 'post', '/postes', { nom: 'C', type: 'surface', couleur: 'rouge' })).status).toBe(400);
  });

  it('refuse un fichier non PDF, et rend la page existante au second appel', async () => {
    const c = monter();
    const corps = { source_type: 'plan', source_id: c.planId, page_number: 1, largeur: 1000, hauteur: 800 };
    const a = await appeler(c, 'post', '/pages', corps);
    const b = await appeler(c, 'post', '/pages', corps);
    expect([a.status, b.status]).toEqual([201, 200]);
    expect(b.body.id).toBe(a.body.id);
    expect((await appeler(c, 'post', '/pages', { ...corps, source_id: `img-${c.tenantId}` })).status).toBe(400);
  });

  it('refuse un calage impossible, une forme croisée et le changement de type d’un poste mesuré', async () => {
    const c = monter();
    const { pageId, posteId } = await preparer(c);
    expect((await appeler(c, 'put', `/pages/${pageId}`, { calage: { ...calage, distanceM: 0 } })).status).toBe(400);
    const croisee = [{ x: 0, y: 0 }, { x: 100, y: 100 }, { x: 100, y: 0 }, { x: 0, y: 100 }];
    expect((await appeler(c, 'post', '/formes', { poste_id: posteId, page_id: pageId, points: croisee })).status).toBe(400);
    await appeler(c, 'post', '/formes', { poste_id: posteId, page_id: pageId, points: carre });
    expect((await appeler(c, 'put', `/postes/${posteId}`, { type: 'lineaire' })).status).toBe(409);
  });
});

describe('métrés : garde-fous', () => {
  it('demande confirmation avant d’emporter des formes', async () => {
    const c = monter();
    const { pageId, posteId } = await preparer(c);
    await appeler(c, 'post', '/formes', { poste_id: posteId, page_id: pageId, points: carre });
    const refus = await appeler(c, 'delete', `/postes/${posteId}`);
    expect(refus.status).toBe(409);
    expect(refus.body).toMatchObject({ code: 'CONFIRM_REQUIRED', formes: 1 });
    expect((await appeler(c, 'delete', `/pages/${pageId}`)).status).toBe(409);
    expect((await appeler(c, 'delete', `/postes/${posteId}?confirm=1`)).status).toBe(200);
  });

  it('n’écrase pas une forme modifiée ailleurs', async () => {
    const c = monter();
    const { pageId, posteId } = await preparer(c);
    const forme = await appeler(c, 'post', '/formes', { poste_id: posteId, page_id: pageId, points: carre });
    const perime = await appeler(c, 'put', `/formes/${forme.body.id}`, { libelle: 'x', base_updated_at: '2000-01-01T00:00:00.000Z' });
    expect(perime.status).toBe(409);
    expect(perime.body.code).toBe('DOC_STALE');
    const ok = await appeler(c, 'put', `/formes/${forme.body.id}`, { libelle: 'Séjour', base_updated_at: forme.body.updated_at });
    expect(ok.status).toBe(200);
    expect(ok.body.libelle).toBe('Séjour');
  });

  it('ne laisse rien lire ni écrire d’un autre cabinet', async () => {
    const mien = monter();
    const autre = monter();
    const eux = await preparer(autre);
    const moi = await preparer(mien);

    expect((await request(app).get(base(autre.projectId)).set(authHeader(mien.token))).status).toBe(404);
    const source = await appeler(mien, 'post', '/pages', { source_type: 'plan', source_id: autre.planId, largeur: 10, hauteur: 10 });
    expect(source.status).toBe(400);
    const forme = await appeler(mien, 'post', '/formes', { poste_id: eux.posteId, page_id: moi.pageId, points: carre });
    expect(forme.status).toBe(400);
    expect((await appeler(mien, 'delete', `/postes/${eux.posteId}?confirm=1`)).status).toBe(404);
    expect((await appeler(mien, 'put', `/pages/${eux.pageId}`, { nom: 'x' })).status).toBe(404);
    expect(fakeSupabaseAdmin.getTable('metre_formes').filter(f => f.tenant_id === autre.tenantId)).toHaveLength(0);
  });

  it('répond une erreur sur une lecture en échec, jamais un métré vide', async () => {
    const c = monter();
    fakeSupabaseAdmin.breakTable('metre_formes');
    try {
      expect((await appeler(c, 'get', '')).status).toBe(500);
    } finally {
      fakeSupabaseAdmin.unbreakTable('metre_formes');
    }
  });

  it('dit « indisponible » sur une instance non migrée', async () => {
    const c = monter();
    const reel = fakeSupabaseAdmin.from.bind(fakeSupabaseAdmin);
    const absente: any = new Proxy({}, {
      get: (_cible, cle) => (cle === 'then'
        ? (resoudre: (v: unknown) => void) => resoudre({ data: null, error: { code: 'PGRST205', message: 'absente' } })
        : () => absente),
    });
    const espion = vi.spyOn(fakeSupabaseAdmin, 'from').mockImplementation(((t: string) => (t.startsWith('metre_') ? absente : reel(t))) as any);
    try {
      const lu = await appeler(c, 'get', '');
      expect(lu.body).toMatchObject({ disponible: false });
      const ecrit = await appeler(c, 'post', '/pages', { source_type: 'plan', source_id: c.planId, largeur: 10, hauteur: 10 });
      expect(ecrit.status).toBe(503);
    } finally {
      espion.mockRestore();
    }
  });
});

describe('métrés : lot d’un poste', () => {
  const lot = (c: Ctx, id: string, projectId = c.projectId) =>
    fakeSupabaseAdmin.seed('project_lots', [{ id, tenant_id: c.tenantId, project_id: projectId, lot_number: '01', lot_title: 'Sols' }]);

  it('rattache un poste à un lot de l’affaire, puis le détache', async () => {
    const c = monter();
    const id = `lot-${c.tenantId}`;
    lot(c, id);
    const cree = await appeler(c, 'post', '/postes', { nom: 'Parquet', type: 'surface', lot_id: id });
    expect(cree.body.lot_id).toBe(id);
    const renomme = await appeler(c, 'put', `/postes/${cree.body.id}`, { nom: 'Parquet chêne' });
    expect(renomme.body.lot_id).toBe(id);
    const detache = await appeler(c, 'put', `/postes/${cree.body.id}`, { lot_id: null });
    expect(detache.body.lot_id).toBeNull();
  });

  it('refuse un lot d’une autre affaire ou d’un autre cabinet', async () => {
    const c = monter();
    const autre = monter();
    lot(c, `ailleurs-${c.tenantId}`, 'autre-affaire');
    lot(autre, `etranger-${autre.tenantId}`);
    for (const lot_id of [`ailleurs-${c.tenantId}`, `etranger-${autre.tenantId}`, 'inconnu']) {
      expect((await appeler(c, 'post', '/postes', { nom: 'A', type: 'surface', lot_id })).status).toBe(400);
    }
  });
});

describe('métrés : annotations', () => {
  const fleche = (page_id: string) => ({ page_id, type: 'fleche', points: [{ x: 10, y: 10 }, { x: 50, y: 50 }], texte: ' Seuil à reprendre ' });

  it('crée, relit, modifie et supprime une annotation sans toucher aux quantités', async () => {
    const c = monter();
    const { pageId, posteId } = await preparer(c);
    await appeler(c, 'post', '/formes', { poste_id: posteId, page_id: pageId, points: carre });
    const cree = await appeler(c, 'post', '/annotations', fleche(pageId));
    expect(cree.status).toBe(201);
    expect(cree.body).toMatchObject({ texte: 'Seuil à reprendre', couleur: '#111827' });
    const modifiee = await appeler(c, 'put', `/annotations/${cree.body.id}`, { texte: 'Seuil' });
    expect(modifiee.body).toMatchObject({ texte: 'Seuil', points: cree.body.points });
    const repeinte = await appeler(c, 'put', `/annotations/${cree.body.id}`, { couleur: '#dc2626' });
    expect(repeinte.body).toMatchObject({ couleur: '#dc2626', texte: 'Seuil', points: cree.body.points });
    const lu = await appeler(c, 'get', '');
    expect(lu.body.annotations).toHaveLength(1);
    expect(lu.body.postes[0].total).toBe(25);
    expect((await appeler(c, 'delete', `/annotations/${cree.body.id}`)).status).toBe(200);
    expect((await appeler(c, 'get', '')).body.annotations).toEqual([]);
  });

  it('refuse une saisie invalide, un autre cabinet et une écriture périmée', async () => {
    const c = monter();
    const { pageId } = await preparer(c);
    for (const mauvaise of [
      { ...fleche(pageId), type: 'nuage' },
      { ...fleche(pageId), points: [{ x: 10, y: 10 }] },
      { ...fleche(pageId), points: [{ x: 10, y: 10 }, { x: 5000, y: 0 }] },
      { page_id: pageId, type: 'texte', points: [{ x: 1, y: 1 }], texte: ' ' },
      { ...fleche(pageId), couleur: 'rouge' },
    ]) expect((await appeler(c, 'post', '/annotations', mauvaise)).status).toBe(400);
    const cree = await appeler(c, 'post', '/annotations', fleche(pageId));
    const autre = monter();
    expect((await appeler(autre, 'delete', `/annotations/${cree.body.id}`)).status).toBe(404);
    expect((await appeler(autre, 'post', '/annotations', fleche(pageId))).status).toBe(400);
    expect((await appeler(c, 'put', `/annotations/${cree.body.id}`, { texte: 'x', base_updated_at: 'ancien' })).status).toBe(409);
  });

  it('demande confirmation avant de retirer une page annotée', async () => {
    const c = monter();
    const { pageId } = await preparer(c);
    await appeler(c, 'post', '/annotations', fleche(pageId));
    expect((await appeler(c, 'delete', `/pages/${pageId}`)).body).toMatchObject({ code: 'CONFIRM_REQUIRED', annotations: 1 });
    expect((await appeler(c, 'delete', `/pages/${pageId}?confirm=1`)).status).toBe(200);
    expect((await appeler(c, 'get', '')).body.annotations).toEqual([]);
  });
});
