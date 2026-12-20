import { beforeAll, expect, it } from 'vitest';
import request from 'supertest';
import { evaluate, factors, parseAssessment, suggestRatings } from '../shared/tenderDecision';
import { authHeader, fakeSupabaseAdmin, getTestApp, makeTenant, makeUser } from './testServer';

let app: Awaited<ReturnType<typeof getTestApp>>;
beforeAll(async () => { app = await getTestApp(); }, 60000);

it('distinguishes missing data, zero and manual overrides', () => {
  expect(evaluate({}, {})).toMatchObject({ min: 0, max: 100, recommendation: 'incomplete' });
  expect(evaluate({ references: 5 }, { references: 0 })).toMatchObject({ min: 0, max: 75 });
  const max = Object.fromEntries(factors.map(k => [k, 5]));
  expect(evaluate(max, {})).toMatchObject({ min: 100, max: 100, recommendation: 'recommended' });
  expect(evaluate(max, { references: 0 }).recommendation).toBe('recommended');
  expect(evaluate(max, { references: 0, team: 0, capacity: 3 }).recommendation).toBe('low');
  expect(evaluate(max, { references: 0, team: 0, capacity: 4 }).recommendation).toBe('review');
});

it('counts distinct references and specialties and does not infer a refusal from silence', () => {
  const bid = { title: 'Collège', client: 'Ville de Metz', partner_analysis: { specialties: ['Structure', 'Fluides'] } };
  const ref = { project_id: 'p', name: 'École', client: 'VILLE DE METZ' };
  const invitation = { specialty_name: 'Structure', status: 'sollicite' };
  expect(suggestRatings(bid, [ref, ref], [invitation]).ratings).toEqual({ references: 2, buyer: 5 });
  const yes = { ...invitation, status: 'accepte' };
  expect(suggestRatings(bid, [], [yes, yes])).toMatchObject({ covered: 1, required: 2, ratings: { team: 3 } });
  expect(suggestRatings({ ...bid, project_category: 'health' }, [ref], []).ratings.references).toBeUndefined();
});

it('rejects invalid factors, out-of-range ratings and invalid decisions', () => {
  const base = { ratings: {}, decision: 'bid', reason: '' };
  for (const ratings of [{ capacity: -1 }, { team: 6 }, { margin: 2.5 }, { bogus: 5 }, { buyer: '4' }, []]) {
    expect(parseAssessment({ ...base, ratings })).toBeNull();
  }
  expect(parseAssessment({ ...base, decision: 'Won' })).toBeNull();
  expect(parseAssessment({ ...base, reason: 'x'.repeat(1001) })).toBeNull();
});

it('saves only the assessment for the current tenant and preserves submission status', async () => {
  const id = 'decision-demo';
  const tenant = makeTenant();
  const owner = makeUser(tenant);
  const other = makeUser(makeTenant());
  fakeSupabaseAdmin.seed('tenders', [{ id, tenant_id: tenant, status: 'Draft', title: 'Collège' }]);
  const url = '/api/tenders/' + id;
  const assessment = { decision: 'pass', ratings: { buyer: 0 }, reason: 'Charge' };
  await request(app).put('/api/tender-assessments/' + id).set(authHeader(other.token)).send(assessment).expect(404);
  await request(app).put('/api/tender-assessments/' + id).set(authHeader(owner.token)).send({}).expect(400);
  await request(app).put('/api/tender-assessments/' + id).set(authHeader(owner.token)).send({ ...assessment, status: 'Won' }).expect(200);
  const saved = await request(app).get(url).set(authHeader(owner.token)).expect(200);
  expect(saved.body).toMatchObject({ status: 'Draft', bid_assessment: assessment });
});
