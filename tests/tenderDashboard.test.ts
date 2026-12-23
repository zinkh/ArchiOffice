import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { buildTenderDashboard, type DashboardTender } from '../shared/tenderDashboard';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';

const now = new Date(2026, 11, 23, 12, 0);
const tender = (id: string, over: Partial<DashboardTender> = {}): DashboardTender => ({ id, title: id, status: 'Draft', ...over });

describe('buildTenderDashboard', () => {
  it('trie les échéances des 30 prochains jours et ignore celles qui sont plus lointaines', () => {
    const { upcoming } = buildTenderDashboard([
      tender('a', { submission_deadline: '2027-01-22', withdrawal_deadline: '2026-12-24' }),
      tender('b', { submission_deadline: '2027-01-23' }),
      tender('c', { submission_deadline: '2026-12-28T12:00', mandatory_visit: true, visit_date: '2026-12-26' }),
    ], [{ id: 'm', tender_id: 'a', title: 'Audition', due_date: '2026-12-28T09:00', completed: false }], [], now);
    expect(upcoming.map(u => [u.tender.id, u.kind, u.daysLeft])).toEqual([
      ['a', 'withdrawal', 1], ['c', 'visit', 3], ['a', 'milestone', 5], ['c', 'submission', 5], ['a', 'submission', 30],
    ]);
  });

  it("garde une date sans heure jusqu'au soir, et la dit échue dès l'heure passée sinon", () => {
    const { upcoming, expired } = buildTenderDashboard([
      tender('jour', { submission_deadline: '2026-12-23' }),
      tender('matin', { submission_deadline: '2026-12-23T11:59' }),
      tender('hier', { submission_deadline: '2026-12-22' }),
    ], [], [], now);
    expect(upcoming.map(u => u.tender.id)).toEqual(['jour']);
    expect(expired.map(e => [e.tender.id, e.daysLate])).toEqual([['matin', 0], ['hier', 1]]);
  });

  it('écarte les dossiers déposés, archivés ou non présentés', () => {
    const past = { submission_deadline: '2026-09-28' };
    const result = buildTenderDashboard([
      tender('depose', { ...past, status: 'Submitted' }),
      tender('archive', { ...past, archived: true }),
      tender('refus', { ...past, bid_assessment: { decision: 'pass' } }),
      tender('refus-sans-date', { bid_assessment: { decision: 'pass' } }),
    ], [], [], now);
    expect(result).toEqual({ upcoming: [], expired: [], withoutDeadline: [], withoutSolicitation: [] });
  });

  it("rappelle un jalon après le dépôt, jamais un jalon terminé ni celui d'un dossier jugé", () => {
    const due = { due_date: '2026-12-30', title: 'Audition' };
    const { upcoming } = buildTenderDashboard([tender('d', { status: 'Submitted' }), tender('p', { status: 'Lost' })], [
      { id: '1', tender_id: 'd', completed: false, ...due }, { id: '2', tender_id: 'd', completed: true, ...due },
      { id: '3', tender_id: 'p', completed: false, ...due },
    ], [], now);
    expect(upcoming.map(u => u.key)).toEqual(['1']);
  });

  it('liste les candidatures en cours sans sollicitation envoyée ni cotraitant nommé', () => {
    const { withoutSolicitation, withoutDeadline } = buildTenderDashboard([
      tender('aucune'), tender('prevue'), tender('envoyee'),
      tender('nommee', { specialties_list: [{ specialty_name: 'Structure', contact_id: 'c' }] }),
      tender('vide', { specialties_list: [{ specialty_name: 'Structure', contact_id: null }] }),
      tender('echue', { submission_deadline: '2026-08-28' }),
    ], [], [{ tender_id: 'prevue', status: 'a_solliciter' }, { tender_id: 'envoyee', status: 'sollicite' }], now);
    expect(withoutSolicitation.map(t => t.id)).toEqual(['aucune', 'prevue', 'vide']);
    expect(withoutDeadline).toHaveLength(5);
  });
});

describe('routes du tableau de bord', () => {
  let app: Express;
  beforeAll(async () => { app = await getTestApp(); });

  it('résume les sollicitations du seul cabinet servi', async () => {
    const mine = makeTenant(); const other = makeTenant();
    const { token } = makeUser(mine);
    fakeSupabaseAdmin.seed('tender_partner_solicitations', [
      { id: 'dash-s1', tenant_id: mine, tender_id: 'dash-t1', specialty_name: 'Fluides', contact_id: 'c', status: 'sollicite' },
      { id: 'dash-s2', tenant_id: other, tender_id: 'dash-t2', specialty_name: 'Fluides', contact_id: 'c', status: 'sollicite' },
    ]);
    const res = await request(app).get('/api/tender-partner-solicitations').query({ view: 'summary' }).set(authHeader(token));
    expect(res.status).toBe(200);
    expect(res.body.map((s: any) => s.tender_id)).toEqual(['dash-t1']);
  });

  it('change le statut ou archive sans toucher aux jalons ni aux autres champs', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId);
    fakeSupabaseAdmin.seed('tenders', [{ id: 'dash-t3', tenant_id: tenantId, title: 'Thermes', notes: 'à garder', status: 'Draft', archived: false }]);
    fakeSupabaseAdmin.seed('milestones', [{ id: 'dash-m1', tenant_id: tenantId, tender_id: 'dash-t3', title: 'Visite', completed: false }]);
    const put = (body: object) => request(app).put('/api/tenders/dash-t3/tracking').set(authHeader(token)).send(body);
    expect((await put({ status: 'Submitted' })).status).toBe(200);
    expect((await put({ archived: true })).status).toBe(200);
    const row = fakeSupabaseAdmin.getTable('tenders').find((t: any) => t.id === 'dash-t3');
    expect(row).toMatchObject({ status: 'Submitted', archived: true, notes: 'à garder', title: 'Thermes' });
    expect(fakeSupabaseAdmin.getTable('milestones').some((m: any) => m.id === 'dash-m1')).toBe(true);
  });

  it("refuse un corps invalide et l'appel d'offres d'un autre cabinet", async () => {
    const owner = makeTenant(); const intruder = makeTenant();
    const { token } = makeUser(intruder);
    fakeSupabaseAdmin.seed('tenders', [{ id: 'dash-t4', tenant_id: owner, title: 'X', status: 'Draft' }]);
    const put = (body: object) => request(app).put('/api/tenders/dash-t4/tracking').set(authHeader(token)).send(body);
    expect((await put({})).status).toBe(400);
    expect((await put({ status: 'Autre' })).status).toBe(400);
    expect((await put({ archived: 'oui' })).status).toBe(400);
    expect((await put({ status: 'Submitted' })).status).toBe(404);
    expect(fakeSupabaseAdmin.getTable('tenders').find((t: any) => t.id === 'dash-t4')?.status).toBe('Draft');
  });
});
