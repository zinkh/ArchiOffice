// Total HT d'une proposition recalculé par le serveur d'après toutes les missions (forfaits compris).
import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';

let app: Express;
beforeAll(async () => { app = await getTestApp(); });

const missions = [
  { id: 'esquisse', name: 'Esquisse', category: 'Mission base', amount: 10368, percentages: { architect: 100 } },
  { id: 'opc', name: 'OPC', category: 'Mission Exécution', amount: 7000, percentages: { architect: 100 } },
];

function seed(extra: Record<string, unknown> = {}) {
  const tenantId = makeTenant();
  const { token } = makeUser(tenantId);
  const id = `p-${Math.random().toString(36).slice(2)}`;
  fakeSupabaseAdmin.seed('proposals', [{
    id, tenant_id: tenantId, title: 'Devis', status: 'Sent', amount: 10368, fee_gross: 10368, vat_rate: 20,
    fee_distribution: JSON.stringify({ missions }), ...extra,
  }]);
  const ligne = () => fakeSupabaseAdmin.getTable('proposals').find(p => p.id === id)!;
  return { id, token, ligne };
}

describe('Proposals : total de toutes les missions', () => {
  it('affiche le total juste sans rien réécrire en base', async () => {
    const { id, token, ligne } = seed();
    const res = await request(app).get('/api/proposals').set(authHeader(token));
    expect(res.body.find((p: any) => p.id === id).amount).toBe(17368);
    expect(ligne().amount).toBe(10368);
  });

  it('n’écrit aucun montant quand la modification ne touche pas aux honoraires', async () => {
    const { id, token, ligne } = seed();
    expect((await request(app).put(`/api/proposals/${id}`).set(authHeader(token)).send({ title: 'Nouveau titre' })).status).toBe(200);
    expect(ligne()).toMatchObject({ title: 'Nouveau titre', amount: 10368, fee_distribution: JSON.stringify({ missions }) });
  });

  it('recalcule le total quand une mission est ajoutée sans montant global (agent, MCP)', async () => {
    const { id, token, ligne } = seed();
    const fee = JSON.stringify({ missions: [...missions, { id: 'x', name: 'Relevé', category: 'Missions complémentaires', amount: 1000, percentages: { architect: 100 } }] });
    const res = await request(app).put(`/api/proposals/${id}`).set(authHeader(token)).send({ fee_distribution: fee });
    expect(res.body.amount).toBe(18368);
    expect(ligne()).toMatchObject({ amount: 18368, fee_gross: 10368 });
  });

  it('ignore un total faux envoyé à la création, garde celui d’un devis sans répartition', async () => {
    const { token } = seed();
    const creer = (corps: object) => request(app).post('/api/proposals').set(authHeader(token)).send({ title: 'Devis', status: 'Draft', ...corps });
    expect((await creer({ amount: 10368, fee_gross: 10368, fee_distribution: JSON.stringify({ missions }) })).body.amount).toBe(17368);
    expect((await creer({ amount: 4200 })).body.amount).toBe(4200);
  });
});
