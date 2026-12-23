// QR code des plans : indice en vigueur, lien public révocable, timbre posé sur le PDF, isolation entre cabinets.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { PDFDocument, degrees } from 'pdf-lib';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';
import { etatDuPlan, type PlanSuite } from '../server/planQr/suite';
import { timbrePdf, timbrerPlan } from '../server/planQr/stamp';

let app: Express;
beforeAll(async () => { app = await getTestApp(); });
afterEach(() => { vi.unstubAllEnvs(); });

const p = (id: string, version: number, parent_id: string | null, name = 'RDC'): PlanSuite =>
  ({ id, name, version, parent_id, index: 'ABCDEF'[version - 1], uploaded_at: `2026-01-0${version}T10:00:00Z` });
const lien = (plan_id: string, anchor_plan_id = plan_id, plan_name = 'RDC') => ({ plan_id, anchor_plan_id, plan_name });

describe('indice en vigueur', () => {
  it('un plan seul est à jour, un plan remplacé est périmé', () => {
    expect(etatDuPlan([p('a', 1, null), p('x', 1, null, 'Étage')], lien('a')).statut).toBe('a_jour');
    const suite = [p('a', 1, null), p('b', 2, 'a'), p('c', 3, 'b')];
    expect(etatDuPlan(suite, lien('a'))).toMatchObject({ statut: 'perime', enVigueur: { id: 'c' } });
    expect(etatDuPlan(suite, lien('c')).statut).toBe('a_jour');
  });
  it('indice intermédiaire disparu : l’ancien n’est jamais déclaré à jour', () => {
    expect(etatDuPlan([p('a', 1, null), p('c', 3, 'b')], lien('a'))).toMatchObject({ statut: 'perime', enVigueur: { id: 'c' } });
  });
  it('plan imprimé supprimé : périmé s’il reste un indice, sinon retiré', () => {
    expect(etatDuPlan([p('a', 1, null)], lien('b', 'a')).statut).toBe('perime');
    expect(etatDuPlan([p('x', 1, null, 'Étage')], lien('b')).statut).toBe('retire');
  });
});

describe('timbre', () => {
  it('toutes les pages sont timbrées, format et rotation conservés', async () => {
    const doc = await PDFDocument.create();
    for (const r of [0, 90, 180, 270]) doc.addPage([1190, 842]).setRotation(degrees(r));
    const sortie = await PDFDocument.load(await timbrerPlan(await doc.save(), { url: 'https://a.test/plan/x', index: 'B', date: '01/02/2026' }, 'bas-droite', 25));
    expect(sortie.getPages().map(x => [x.getWidth(), x.getRotation().angle])).toEqual([[1190, 0], [1190, 90], [1190, 180], [1190, 270]]);
    for (const page of sortie.getPages()) expect(String(page.node.Resources())).toContain('/XObject');
  });
  it('un indice hors alphabet latin ne fait pas échouer le timbre', async () => {
    expect((await timbrePdf({ url: 'https://a.test', index: 'β→', date: null }, 20)).length).toBeGreaterThan(500);
  });
});

let n = 0;
async function cabinet(contenu?: Buffer) {
  const tenantId = makeTenant();
  const { token } = makeUser(tenantId);
  const projectId = `pqr-${++n}`;
  const planId = `plqr-${n}`;
  const file_url = `https://fake.supabase.test/storage/v1/object/public/plans/${tenantId}/${planId}.pdf`;
  const doc = await PDFDocument.create();
  doc.addPage([842, 595]);
  await fakeSupabaseAdmin.storage.from('plans').upload(`${tenantId}/${planId}.pdf`, contenu ?? Buffer.from(await doc.save()), { contentType: 'application/pdf' });
  fakeSupabaseAdmin.seed('projects', [{ id: projectId, tenant_id: tenantId, name: 'École' }]);
  const seed = (id: string, version: number, parent_id: string | null) => fakeSupabaseAdmin.seed('plans', [{ ...p(id, version, parent_id), tenant_id: tenantId, project_id: projectId, file_url }]);
  seed(planId, 1, null);
  return { tenantId, planId, seed, auth: authHeader(token) };
}
const pdf = (c: { planId: string; auth: any }, body: object = {}) => request(app).post(`/api/plans/${c.planId}/qr/pdf`).set(c.auth).send(body);
const jeton = async (c: { planId: string; auth: any }) => (await request(app).get(`/api/plans/${c.planId}/qr`).set(c.auth)).body.url?.split('/plan/')[1];
const publique = (t: string, suite = '') => request(app).get(`/api/public/plan/${t}${suite}`);

describe('routes', () => {
  it('génère le plan timbré, réutilise le même lien, et la page publique suit les indices', async () => {
    const c = await cabinet();
    expect(await jeton(c)).toBeUndefined();
    const res = await pdf(c);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('application/pdf');
    const t = await jeton(c);
    expect((await pdf(c, { mode: 'etiquette' })).status).toBe(200);
    expect(await jeton(c)).toBe(t);

    const ok = await publique(t);
    expect(ok.body).toMatchObject({ statut: 'a_jour', operation: 'École', plan: 'RDC', imprime: { indice: 'A' }, enVigueur: { indice: 'A' } });
    expect(JSON.stringify(ok.body)).not.toContain(c.tenantId);
    c.seed(`${c.planId}-b`, 2, c.planId);
    expect((await publique(t)).body).toMatchObject({ statut: 'perime', imprime: { indice: 'A' }, enVigueur: { indice: 'B' } });
    expect((await publique(t, '/fichier')).body.url).toContain('token=');
  });

  it('suppressions : un indice intermédiaire renommé ou le plan imprimé ne cassent pas la suite', async () => {
    const c = await cabinet();
    await pdf(c);
    const t = await jeton(c);
    c.seed(`${c.planId}-b`, 2, c.planId);
    c.seed(`${c.planId}-c`, 3, `${c.planId}-b`);
    await request(app).put(`/api/plans/${c.planId}-c`).set(c.auth).send({ name: 'Autre nom' });
    expect((await request(app).delete(`/api/plans/${c.planId}-b`).set(c.auth)).status).toBe(200);
    expect((await publique(t)).body).toMatchObject({ statut: 'perime', enVigueur: { indice: 'C' } });
    await request(app).delete(`/api/plans/${c.planId}`).set(c.auth);
    expect((await publique(t)).body).toMatchObject({ statut: 'perime', enVigueur: { indice: 'C' } });
    await request(app).delete(`/api/plans/${c.planId}-c`).set(c.auth);
    expect((await publique(t)).body).toMatchObject({ statut: 'retire', enVigueur: null });
    expect((await publique(t, '/fichier')).status).toBe(404);
  });

  it('lien désactivé : l’ancien QR code ne répond plus, une nouvelle génération crée un autre lien', async () => {
    const c = await cabinet();
    await pdf(c);
    const t = await jeton(c);
    expect((await request(app).delete(`/api/plans/${c.planId}/qr`).set(c.auth)).status).toBe(200);
    expect((await publique(t)).status).toBe(404);
    expect((await publique(t, '/fichier')).status).toBe(404);
    await pdf(c);
    expect(await jeton(c)).not.toBe(t);
    expect((await publique('x'.repeat(22))).status).toBe(404);
  });

  it('refuse un fichier non PDF, un PDF illisible, le poste local et un autre cabinet', async () => {
    const dwg = await cabinet(Buffer.from('AC1032 dessin'));
    expect((await pdf(dwg)).status).toBe(415);
    expect((await pdf(dwg, { mode: 'etiquette' })).status).toBe(200);
    expect((await pdf(await cabinet(Buffer.from('%PDF-1.7 abîmé')))).status).toBe(422);
    const c = await cabinet();
    const intrus = { planId: c.planId, auth: dwg.auth };
    expect((await pdf(intrus)).status).toBe(404);
    expect((await request(app).get(`/api/plans/${c.planId}/qr`).set(dwg.auth)).status).toBe(404);
    expect((await request(app).delete(`/api/plans/${c.planId}/qr`).set(dwg.auth)).status).toBe(404);
    vi.stubEnv('OFFLINE_MODE', 'true');
    expect((await pdf(c)).status).toBe(409);
  });
});
