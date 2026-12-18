// Récapitulatif dynamique du RAO : server/routes/actRecapitulatif.ts
import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';

let app: Express;
beforeAll(async () => { app = await getTestApp(); });

let n = 0;
/** `fabrique` reçoit les identifiants de lots de l'affaire et rend la consultation à enregistrer (ou null). */
function monter(fabrique: (lot5: string, lot7: string) => unknown | null) {
  const tenantId = makeTenant();
  const { token } = makeUser(tenantId);
  const projectId = `rc-p${++n}`;
  const lot5 = `${projectId}-l5`;
  const lot7 = `${projectId}-l7`;
  fakeSupabaseAdmin.seed('projects', [{ id: projectId, tenant_id: tenantId, name: 'IUT Longwy', client: 'UL', status: 'Planning' }]);
  fakeSupabaseAdmin.seed('project_lots', [
    { id: lot5, tenant_id: tenantId, project_id: projectId, lot_number: '5', lot_title: 'Plâtrerie' },
    { id: lot7, tenant_id: tenantId, project_id: projectId, lot_number: '7', lot_title: 'Électricité' },
  ]);
  const consultation = fabrique(lot5, lot7);
  if (consultation) fakeSupabaseAdmin.seed('act_data', [{ id: crypto.randomUUID(), tenant_id: tenantId, project_id: projectId, consultation }]);
  return { tenantId, projectId, auth: authHeader(token), url: `/api/projects/${projectId}/act-recapitulatif` };
}

describe('Récapitulatif du RAO (lecture)', () => {
  it('calcule le récapitulatif depuis la consultation enregistrée', async () => {
    const a = monter((l5, l7) => ({
      entreprises: [{ id: 'stan', nom: 'STAN' }, { id: 'dessa', nom: 'DESSA' }],
      offres: [
        { lot_id: l5, entreprise_id: 'stan', montant_base: 40000, conforme: false, motif_nc: 'Non titulaire du lot 5' },
        { lot_id: l7, entreprise_id: 'dessa', montant_base: 30000, conforme: true },
      ],
      attributions: [{ lot_id: l7, entreprise_id: 'dessa', montant: 30000 }],
    }));
    const r = await request(app).get(a.url).set(a.auth);
    expect(r.status).toBe(200);
    expect(r.body.consultation).toBe(true);
    const rec = r.body.recapitulatif;
    expect(rec.totalRetenuHT).toBe(30000);
    expect(rec.totalRetenuTTC).toBe(36000);
    expect(rec.lotsInfructueux.map((l: any) => l.statut)).toEqual(['sans_offre_reguliere']);
    expect(rec.lignes[0].classement[0]).toMatchObject({ statut: 'irreguliere', motif: 'Non titulaire du lot 5' });
  });

  it('première ouverture : pas de consultation, ce n\'est pas une erreur', async () => {
    const a = monter(() => null);
    const r = await request(app).get(a.url).set(a.auth);
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ consultation: false, recapitulatif: null });
  });

  it('refuse l\'affaire d\'un autre cabinet (404)', async () => {
    const a = monter(() => ({ entreprises: [], offres: [], attributions: [] }));
    const autre = makeUser(makeTenant());
    const r = await request(app).get(a.url).set(authHeader(autre.token));
    expect(r.status).toBe(404);
  });
});
