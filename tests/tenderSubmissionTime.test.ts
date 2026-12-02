// Heure limite de remise d'un appel d'offres (tenders.submission_time, supabase/migrate_tender_submission_time.sql) :
// la date reste dans submission_deadline, l'heure est facultative, normalisée en HH:mm, jamais effacée par un client
// qui ne l'envoie pas (agents MCP, anciens écrans).
import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';

let app: Express;

beforeAll(async () => {
  app = await getTestApp();
});

const stored = (id: string) => fakeSupabaseAdmin.getTable('tenders').find((t: any) => t.id === id) as any;

describe('tenders.submission_time', () => {
  it('enregistre l\'heure normalisée à la création', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId);
    const res = await request(app).post('/api/tenders').set(authHeader(token)).send({
      id: 'tender-time-1', title: 'Affaire', client: 'Client', submission_deadline: '2027-01-12', submission_time: '12h00', type: 'MAPA',
    });
    expect(res.status).toBe(201);
    expect(stored('tender-time-1')).toMatchObject({ submission_deadline: '2027-01-12', submission_time: '12:00' });
  });

  it('ignore une heure invalide ou absente à la création', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId);
    await request(app).post('/api/tenders').set(authHeader(token)).send({ id: 'tender-time-2', title: 'A', client: 'C', submission_deadline: '2027-01-12', submission_time: '25:99', type: 'MAPA' });
    await request(app).post('/api/tenders').set(authHeader(token)).send({ id: 'tender-time-3', title: 'A', client: 'C', submission_deadline: '2027-01-12', type: 'MAPA' });
    expect(stored('tender-time-2').submission_time).toBeNull();
    expect(stored('tender-time-3').submission_time).toBeNull();
  });

  it('met à jour l\'heure, la conserve si le client ne l\'envoie pas, l\'efface sur null', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId);
    const id = 'tender-time-4';
    fakeSupabaseAdmin.seed('tenders', [{ id, tenant_id: tenantId, title: 'Affaire', client: 'Client', submission_deadline: '2027-01-12', submission_time: '12:00', status: 'Draft' }]);
    const base = { title: 'Affaire', client: 'Client', submission_deadline: '2027-01-12', status: 'Draft' };

    await request(app).put(`/api/tenders/${id}`).set(authHeader(token)).send({ ...base, notes: 'sans heure dans la requête' });
    expect(stored(id).submission_time).toBe('12:00');

    await request(app).put(`/api/tenders/${id}`).set(authHeader(token)).send({ ...base, submission_time: '17:30' });
    expect(stored(id).submission_time).toBe('17:30');

    await request(app).put(`/api/tenders/${id}`).set(authHeader(token)).send({ ...base, submission_time: null });
    expect(stored(id).submission_time).toBeNull();
  });
});
