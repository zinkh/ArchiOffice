import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';
import { departmentOfPostalCode, sanitizeGroupMembers, scoreTenderMatch } from '../server/awardNoticeStore';

const noticeText = readFileSync(join(__dirname, 'fixtures', 'avis-26-116815.txt'), 'utf8');
const withId = (idweb: string) => noticeText.replaceAll('26-116815', idweb);

let app: Express;

beforeAll(async () => {
  app = await getTestApp();
});

function enterpriseUser() {
  const tenantId = makeTenant({ plan: 'enterprise' });
  return { tenantId, ...makeUser(tenantId) };
}

describe('veille concurrentielle : réservée au plan Enterprise', () => {
  it.each(['trial', 'starter', 'pro', 'expired'])('refuse le plan %s sur toutes les routes', async plan => {
    const tenantId = makeTenant({ plan });
    const { token } = makeUser(tenantId);
    const calls = [
      request(app).post('/api/award-notices/preview').set(authHeader(token)).send({ text: noticeText }),
      request(app).post('/api/award-notices/import').set(authHeader(token)).send({ text: noticeText }),
      request(app).get('/api/award-notices').set(authHeader(token)),
      request(app).get('/api/award-notices/inconnu').set(authHeader(token)),
      request(app).post('/api/award-notices/inconnu/competitors').set(authHeader(token)).send({ tender_id: 'x' }),
      request(app).put('/api/award-notices/inconnu/status').set(authHeader(token)).send({ status: 'ignore' }),
    ];
    for (const res of await Promise.all(calls)) {
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('ENTERPRISE_ONLY');
    }
  });

  it('n\'écrit rien en base pour un cabinet non Enterprise', async () => {
    const tenantId = makeTenant({ plan: 'pro' });
    const { token } = makeUser(tenantId);
    const before = fakeSupabaseAdmin.getTable('award_notices').length;
    await request(app).post('/api/award-notices/import').set(authHeader(token)).send({ text: noticeText });
    expect(fakeSupabaseAdmin.getTable('award_notices').length).toBe(before);
  });
});

describe('import d\'un avis de résultats', () => {
  it('lit l\'avis, enregistre lauréat et groupement, et reste idempotent', async () => {
    const { token, tenantId } = enterpriseUser();
    const preview = await request(app).post('/api/award-notices/preview').set(authHeader(token)).send({ text: noticeText });
    expect(preview.status).toBe(200);
    expect(preview.body.notice.idweb).toBe('26-116815');
    expect(preview.body.existing).toBeNull();

    const first = await request(app).post('/api/award-notices/import').set(authHeader(token)).send({ text: noticeText });
    expect(first.status).toBe(201);
    expect(first.body.visibility).toBe('private');
    expect(first.body.notice.tenant_id).toBe(tenantId);
    expect(first.body.notice.department).toBe('67');
    expect(first.body.notice.offers_received).toBe(4);

    const id = first.body.notice.id;
    const detail = await request(app).get(`/api/award-notices/${id}`).set(authHeader(token));
    expect(detail.status).toBe(200);
    expect(detail.body.winners).toHaveLength(1);
    expect(detail.body.winners[0].department).toBe('75');
    expect(detail.body.members).toHaveLength(7);
    expect(detail.body.members[0]).toMatchObject({ name: 'Grabli Architecture Sasu', is_mandataire: true, role: 'architecte' });
    expect(detail.body.link.status).toBe('nouveau');

    const second = await request(app).post('/api/award-notices/import').set(authHeader(token)).send({ text: noticeText });
    expect(second.status).toBe(200);
    expect(second.body.created).toBe(false);
    expect(fakeSupabaseAdmin.getTable('award_winners').filter((w: any) => w.notice_id === id)).toHaveLength(1);
  });

  it('prend le groupement corrigé par la personne, avec rôles contrôlés', async () => {
    const { token } = enterpriseUser();
    const text = withId('26-200001');
    const res = await request(app).post('/api/award-notices/import').set(authHeader(token)).send({
      text,
      group_members: [
        { name: 'Cabinet A', role: 'architecte', isMandataire: true },
        { name: 'BET B', role: 'inconnu', isMandataire: true },
        { name: '   ' },
      ],
    });
    expect(res.status).toBe(201);
    const members = fakeSupabaseAdmin.getTable('award_group_members').filter((m: any) => m.notice_id === res.body.notice.id);
    expect(members.map((m: any) => [m.name, m.role, m.is_mandataire])).toEqual([
      ['Cabinet A', 'architecte', true],
      ['BET B', 'autre', false],
    ]);
  });

  it('refuse un texte qui n\'est pas un avis de résultats', async () => {
    const { token } = enterpriseUser();
    const res = await request(app).post('/api/award-notices/import').set(authHeader(token)).send({ text: 'Bonjour, ceci n\'est pas un avis.' });
    expect(res.status).toBe(400);
    const empty = await request(app).post('/api/award-notices/import').set(authHeader(token)).send({});
    expect(empty.status).toBe(400);
  });

  it('ne modifie jamais un avis public : le contenu déposé est ignoré', async () => {
    const { token, tenantId } = enterpriseUser();
    fakeSupabaseAdmin.seed('award_notices', [{ id: 'pub-1', tenant_id: null, idweb: '26-300000', source: 'boamp', title: 'Titre officiel', notice_date: '2026-10-01' }]);
    const res = await request(app).post('/api/award-notices/import').set(authHeader(token)).send({ text: withId('26-300000') });
    expect(res.status).toBe(200);
    expect(res.body.visibility).toBe('public');
    expect(res.body.notice.title).toBe('Titre officiel');
    expect(fakeSupabaseAdmin.getTable('award_winners').filter((w: any) => w.notice_id === 'pub-1')).toHaveLength(0);
    expect(fakeSupabaseAdmin.getTable('tenant_award_notices').some((l: any) => l.tenant_id === tenantId && l.notice_id === 'pub-1')).toBe(true);
  });
});

describe('isolation entre cabinets', () => {
  it('un avis privé est introuvable pour un autre cabinet, même Enterprise', async () => {
    const a = enterpriseUser();
    const b = enterpriseUser();
    const imported = await request(app).post('/api/award-notices/import').set(authHeader(a.token)).send({ text: withId('26-400000') });
    const id = imported.body.notice.id;

    expect((await request(app).get(`/api/award-notices/${id}`).set(authHeader(b.token))).status).toBe(404);
    expect((await request(app).put(`/api/award-notices/${id}/status`).set(authHeader(b.token)).send({ status: 'ignore' })).status).toBe(404);
    const list = await request(app).get('/api/award-notices').set(authHeader(b.token));
    expect(list.body.some((n: any) => n.id === id)).toBe(false);
    const own = await request(app).get('/api/award-notices').set(authHeader(a.token));
    expect(own.body.some((n: any) => n.id === id)).toBe(true);
  });

  it('chaque cabinet garde son propre avis privé pour un même numéro', async () => {
    const a = enterpriseUser();
    const b = enterpriseUser();
    const text = withId('26-500000');
    const ra = await request(app).post('/api/award-notices/import').set(authHeader(a.token)).send({ text });
    const rb = await request(app).post('/api/award-notices/import').set(authHeader(b.token)).send({ text });
    expect(ra.status).toBe(201);
    expect(rb.status).toBe(201);
    expect(ra.body.notice.id).not.toBe(rb.body.notice.id);
  });
});

describe('analyse concurrentielle d\'un appel d\'offres', () => {
  it('ajoute le lauréat comme concurrent, sans doublon, avec le groupement', async () => {
    const { token, tenantId } = enterpriseUser();
    fakeSupabaseAdmin.seed('tenders', [{ id: 'tender-aw-1', tenant_id: tenantId, title: 'Pharmacie thérapie cellulaire Strasbourg', client: 'HUS Etablissement support du GHT 10' }]);
    const imported = await request(app).post('/api/award-notices/import').set(authHeader(token)).send({ text: withId('26-600000') });
    const id = imported.body.notice.id;

    const detail = await request(app).get(`/api/award-notices/${id}`).set(authHeader(token));
    expect(detail.body.suggestions[0]).toMatchObject({ tender_id: 'tender-aw-1' });

    const first = await request(app).post(`/api/award-notices/${id}/competitors`).set(authHeader(token)).send({ tender_id: 'tender-aw-1' });
    expect(first.status).toBe(200);
    expect(first.body).toEqual({ created: 1, skipped: 0 });
    const again = await request(app).post(`/api/award-notices/${id}/competitors`).set(authHeader(token)).send({ tender_id: 'tender-aw-1' });
    expect(again.body).toEqual({ created: 0, skipped: 1 });

    const competitors = await request(app).get('/api/tender-competitors?tender_id=tender-aw-1').set(authHeader(token));
    expect(competitors.body).toHaveLength(1);
    expect(competitors.body[0]).toMatchObject({ name: 'Groupement GRABLI Architecture', outcome: 'laureat', award_notice_id: id, risk_level: 'eleve' });
    expect(competitors.body[0].info).toMatch(/Groupement : Grabli Architecture Sasu \(mandataire\)/);
    expect(competitors.body[0].info).toMatch(/4 offres reçues/);

    const after = await request(app).get(`/api/award-notices/${id}`).set(authHeader(token));
    expect(after.body.link).toMatchObject({ status: 'rapproche', tender_id: 'tender-aw-1' });
  });

  it('refuse un appel d\'offres d\'un autre cabinet', async () => {
    const { token } = enterpriseUser();
    const other = makeTenant();
    fakeSupabaseAdmin.seed('tenders', [{ id: 'tender-aw-foreign', tenant_id: other, title: 'Secret', client: 'Client' }]);
    const imported = await request(app).post('/api/award-notices/import').set(authHeader(token)).send({ text: withId('26-700000') });
    const res = await request(app).post(`/api/award-notices/${imported.body.notice.id}/competitors`).set(authHeader(token)).send({ tender_id: 'tender-aw-foreign' });
    expect(res.status).toBe(400);
    expect(fakeSupabaseAdmin.getTable('tender_competitors').some((c: any) => c.tender_id === 'tender-aw-foreign')).toBe(false);
  });

  it('écarte un avis, puis le remet à nouveau, et refuse un statut inconnu', async () => {
    const { token } = enterpriseUser();
    const imported = await request(app).post('/api/award-notices/import').set(authHeader(token)).send({ text: withId('26-800000') });
    const id = imported.body.notice.id;
    expect((await request(app).put(`/api/award-notices/${id}/status`).set(authHeader(token)).send({ status: 'ignore' })).status).toBe(200);
    expect((await request(app).get(`/api/award-notices/${id}`).set(authHeader(token))).body.link.status).toBe('ignore');
    expect((await request(app).put(`/api/award-notices/${id}/status`).set(authHeader(token)).send({ status: 'rapproche' })).status).toBe(400);
  });
});

describe('fonctions pures du magasin', () => {
  it('departmentOfPostalCode', () => {
    expect(departmentOfPostalCode('67000')).toBe('67');
    expect(departmentOfPostalCode('75 011')).toBe('75');
    expect(departmentOfPostalCode('20100')).toBe('2A');
    expect(departmentOfPostalCode('20200')).toBe('2B');
    expect(departmentOfPostalCode('97400')).toBe('974');
    expect(departmentOfPostalCode('7500')).toBeNull();
    expect(departmentOfPostalCode(null)).toBeNull();
  });

  it('sanitizeGroupMembers garde un seul mandataire et ignore les lignes vides', () => {
    expect(sanitizeGroupMembers('pas une liste')).toBeNull();
    const members = sanitizeGroupMembers([
      { name: 'A', role: 'bet', isMandataire: true },
      { name: 'B', role: 'bet', isMandataire: true },
      { name: '' },
    ]);
    expect(members).toEqual([
      { name: 'A', role: 'bet', isMandataire: true },
      { name: 'B', role: 'bet', isMandataire: false },
    ]);
  });

  it('scoreTenderMatch exige un acheteur ou un intitulé en commun', () => {
    const notice = { title: 'Concours de maîtrise d\'oeuvre pharmacie Strasbourg', buyer_name: 'HUS-Etablissement support du GHT 10' };
    expect(scoreTenderMatch(notice, { id: 't1', title: 'Autre sujet sans rapport', client: 'Une commune' })).toBeNull();
    const same = scoreTenderMatch(notice, { id: 't2', title: 'Pharmacie Strasbourg maîtrise', client: 'HUS Etablissement support du GHT 10' });
    expect(same?.score).toBeGreaterThanOrEqual(80);
    expect(same?.reasons).toContain('Même acheteur');
  });
});

it('classe les avis et applique la correction du cabinet aux statistiques uniquement pour ce cabinet', async () => {
  const a = enterpriseUser();
  const b = enterpriseUser();
  fakeSupabaseAdmin.seed('award_notices', [
    { id: 'public-cat', department: '09', tenant_id: null, title: 'Extension du Centre Hospitalier de Toul' },
    { id: 'public-school', department: '09', tenant_id: null, title: 'RÉHABILITATION DU LYCÉE' },
  ]);
  const update = (category: string | null) => request(app).put('/api/award-notices/public-cat/category')
    .set(authHeader(a.token)).send({ category });
  await update('unknown').expect(400);
  await update('sports').expect(200);
  const stats = await request(app).get('/api/award-notices/stats?category=sports').set(authHeader(a.token)).expect(200);
  expect(stats.body.totals.notices).toBe(1);
  expect(stats.body.byCategory).toEqual([{ key: 'sports', label: 'sports', count: 1 }]);
  const list = (token: string) => request(app).get('/api/award-notices?category=health').set(authHeader(token));
  expect((await list(a.token)).body).toHaveLength(0);
  expect((await list(b.token)).body).toHaveLength(1);
  await update(null).expect(200);
  expect((await list(a.token)).body).toHaveLength(1);
  const all = await request(app).get('/api/award-notices/stats?department=09').set(authHeader(a.token));
  expect(all.body.byCategory.map((row: any) => row.key).sort()).toEqual(['education', 'health']);
});

it('enregistre la catégorie de la candidature sans modifier les autres champs', async () => {
  const a = enterpriseUser();
  const b = enterpriseUser();
  fakeSupabaseAdmin.seed('tenders', [{ id: 'cat-tender', tenant_id: a.tenantId, title: 'Projet' }]);
  const url = '/api/tenders/cat-tender/category';
  await request(app).put(url).set(authHeader(b.token)).send({ category: 'sports' }).expect(404);
  await request(app).put(url).set(authHeader(a.token)).send({ category: 'housing' }).expect(200);
  const saved = await request(app).get('/api/tenders/cat-tender').set(authHeader(a.token)).expect(200);
  expect(saved.body).toMatchObject({ title: 'Projet', project_category: 'housing' });
});

it('inclut la deuxième page dans les statistiques et le filtre par catégorie', async () => {
  const { token, tenantId } = enterpriseUser();
  fakeSupabaseAdmin.seed('award_notices', Array.from({ length: 1001 }, (_, index) => ({
    id: 'bulk-' + String(index).padStart(4, '0'), tenant_id: tenantId, department: '81',
    title: index === 1000 ? 'Gymnase' : 'École élémentaire',
    notice_date: index === 1000 ? '2024-01-01' : '2025-01-01',
  })));
  const stats = await request(app).get('/api/award-notices/stats?department=81').set(authHeader(token)).expect(200);
  expect(stats.body.totals.notices).toBe(1001);
  const sports = await request(app).get('/api/award-notices?department=81&category=sports').set(authHeader(token)).expect(200);
  expect(sports.body.map((row: any) => row.id)).toEqual(['bulk-1000']);
});

it('croise les critères du cabinet et limite la fiche aux avis visibles sans doublonner les lots', async () => {
  const a = enterpriseUser();
  const b = enterpriseUser();
  const url = '/api/award-notices';
  fakeSupabaseAdmin.seed('award_notices', [
    { id: 'public-profile', title: 'Extension du collège', tenant_id: null },
    { id: 'private-profile', title: 'Extension confidentielle', tenant_id: b.tenantId },
  ]);
  fakeSupabaseAdmin.seed('award_winners', ['public-profile','public-profile','private-profile'].map((notice_id, index) =>
    ({ id: 'winner-' + index, notice_id, name: 'Test Studio', name_normalized: 'teststudio' })));
  fakeSupabaseAdmin.seed('award_group_members', [{ id: 'member-test', notice_id: 'public-profile', name: 'BET A', name_normalized: 'beta', role: 'bet' }]);
  const save = (facets: object) => request(app).put(url + '/public-profile/category').set(authHeader(a.token)).send({ facets });
  await save({ works: 'invalide' }).expect(400);
  await save({ works: 'renovation', mission: 'moe' }).expect(200);
  const stats = (token: string, facets: object) => request(app).get(url + '/stats').set(authHeader(token))
    .query({ winner: 'teststudio', facets: JSON.stringify(facets) }).expect(200);
  const { body } = await stats(a.token, { works: 'renovation', mission: 'moe' });
  expect(body.profile.awards.map((a: any) => a.id)).toEqual(['public-profile']);
  expect(body.topWinners[0].count).toBe(1);
  expect(body.profile.partners[0].label).toBe('BET A');
  expect((await stats(b.token, { works: 'renovation' })).body.totals.notices).toBe(0);
  await save({}).expect(200);
  expect((await stats(a.token, { works: 'extension' })).body.totals.notices).toBe(1);
});

it('isole le bilan de candidature par cabinet et refuse les frais négatifs', async () => {
  const a = enterpriseUser();
  const b = enterpriseUser();
  fakeSupabaseAdmin.seed('tenders', [{ id: 'cost-test', tenant_id: a.tenantId, title: 'Projet' }]);
  const url = '/api/tenders/cost-test/bid-costs';
  const data = { hours: 2, rate: 45, expenses: 0, fees: null, reason: 'price' };
  await request(app).put(url).set(authHeader(b.token)).send(data).expect(404);
  await request(app).put(url).set(authHeader(a.token)).send({ ...data, expenses: -1 }).expect(400);
  await request(app).put(url).set(authHeader(a.token)).send(data).expect(200);
  const saved = await request(app).get('/api/tenders/cost-test').set(authHeader(a.token)).expect(200);
  expect(saved.body).toMatchObject({ title: 'Projet', bid_costs: data });
});
