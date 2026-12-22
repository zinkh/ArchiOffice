// Index BTP de l'INSEE : lecture SDMX, enregistrement (nouvelles valeurs,
// valeurs révisées) et routes server/routes/indexBtp.ts.
import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';
import { enregistrerSeries, parserSdmxIndexBtp, periodeAttendue, synchronisationDue, syncJour, synchroniserIndexBtp } from '../server/indexBtpInsee';

// Extrait au format StructureSpecificData du flux INDEX-BT-TP-DIV-IM-2010.
const sdmx = (bt01Oct: string, qualOct = 'DEF') => `<?xml version="1.0" encoding="UTF-8"?>
<message:StructureSpecificData xmlns:message="http://www.sdmx.org/resources/sdmxml/schemas/v2_1/message">
  <message:Header><message:ID>X</message:ID></message:Header>
  <message:DataSet>
    <Series IDBANK="001710986" FREQ="M" INDICATEUR="BT" CONSTRUCTION_ACTIVITE="BT01" SERIE_ARRETEE="SO"
      TITLE_FR="Index du bâtiment - BT01 - Tous corps d'état - Base 2010">
      <Obs TIME_PERIOD="2026-10" OBS_VALUE="${bt01Oct}" OBS_STATUS="A" OBS_QUAL="${qualOct}"/>
      <Obs TIME_PERIOD="2026-09" OBS_VALUE="139.4" OBS_STATUS="A" OBS_QUAL="DEF"/>
    </Series>
    <Series IDBANK="001710960" FREQ="M" INDICATEUR="BT" CONSTRUCTION_ACTIVITE="BT16B" SERIE_ARRETEE="SO"
      TITLE_FR="Index du bâtiment - BT16b - Charpente bois - Base 2010">
      <Obs TIME_PERIOD="2026-10" OBS_VALUE="147.6" OBS_STATUS="A" OBS_QUAL="DEF"/>
    </Series>
    <Series IDBANK="001711007" FREQ="M" INDICATEUR="TP" CONSTRUCTION_ACTIVITE="TP01" SERIE_ARRETEE="SO"
      TITLE_FR="Index Travaux Publics - TP01 - Index général tous travaux - Base 2010">
      <Obs TIME_PERIOD="2026-10" OBS_VALUE="143.2" OBS_STATUS="A" OBS_QUAL="DEF"/>
    </Series>
    <Series IDBANK="001711020" FREQ="M" INDICATEUR="IM_CONSTRUCTION" CONSTRUCTION_ACTIVITE="SO" SERIE_ARRETEE="SO"
      TITLE_FR="Indice de réactualisation">
      <Obs TIME_PERIOD="2026-10" OBS_VALUE="1.4286" OBS_STATUS="A" OBS_QUAL="DEF"/>
    </Series>
  </message:DataSet>
</message:StructureSpecificData>`;

const fetcher = (xml: string) => (async () => ({ ok: true, status: 200, text: async () => xml })) as any;

let app: Express;
beforeAll(async () => { app = await getTestApp(); });

describe('Index BTP INSEE', () => {
  it('lit le SDMX : code, famille, libellé, statut', () => {
    const series = parserSdmxIndexBtp(sdmx('139.3', 'P'));
    expect(series.map((s) => s.code)).toEqual(['BT01', 'BT16B', 'TP01']);
    expect(series[0]).toMatchObject({ famille: 'BT', libelle: "Tous corps d'état", idbank: '001710986' });
    expect(series[0].observations[0]).toMatchObject({ periode: '2026-10', valeur: 139.3, statut: 'provisoire' });
    expect(series[2].famille).toBe('TP');
  });

  it('enregistre puis compte une valeur provisoire devenue définitive et révisée', async () => {
    const premier = await enregistrerSeries(fakeSupabaseAdmin, parserSdmxIndexBtp(sdmx('139.3', 'P')), '2026-01');
    expect(premier).toMatchObject({ nb_series: 3, nb_nouvelles: 4, nb_revisees: 0, derniere_periode: '2026-10' });
    const second = await enregistrerSeries(fakeSupabaseAdmin, parserSdmxIndexBtp(sdmx('139.5')), '2026-01');
    expect(second).toMatchObject({ nb_nouvelles: 0, nb_revisees: 1 });
    const bt01 = fakeSupabaseAdmin.getTable('ref_index_btp_valeurs').find((v) => v.code === 'BT01' && v.periode === '2026-10');
    expect(bt01).toMatchObject({ valeur: 139.5, statut: 'definitif', valeur_precedente: 139.3 });
  });

  it('journalise une synchronisation et sert les valeurs aux routes', async () => {
    const bilan = await synchroniserIndexBtp(fakeSupabaseAdmin, fetcher(sdmx('139.5')));
    expect(bilan.ok).toBe(true);
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId);
    const series = await request(app).get('/api/index-btp/series').set(authHeader(token));
    expect(series.status).toBe(200);
    expect(series.body.series.map((s: any) => s.code)).toContain('BT01');
    const valeurs = await request(app).get('/api/index-btp/valeurs?codes=BT01,TP01&depuis=2026-10').set(authHeader(token));
    expect(valeurs.status).toBe(200);
    expect(valeurs.body).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'BT01', periode: '2026-10', valeur: 139.5, statut: 'definitif' }),
      expect.objectContaining({ code: 'TP01', valeur: 143.2 }),
    ]));
    expect((await request(app).get('/api/index-btp/valeurs?codes=bad!').set(authHeader(token))).status).toBe(400);
  });

  it('une réponse INSEE en échec est journalisée sans rien écrire', async () => {
    const bilan = await synchroniserIndexBtp(fakeSupabaseAdmin, (async () => ({ ok: false, status: 503, text: async () => '' })) as any);
    expect(bilan).toMatchObject({ ok: false });
    expect(bilan.erreur).toMatch(/503/);
  });

  it('réserve la saisie de secours à l’administrateur de la plateforme', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId, 'admin');
    const put = await request(app).put('/api/index-btp/valeurs').set(authHeader(token))
      .send({ code: 'BT01', periode: '2026-11', valeur: 140 });
    expect(put.status).toBe(403);
  });
});

describe('Situation : index appliqués et régularisation', () => {
  it('garde les index et déduit le montant de la régularisation de ses lignes', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId);
    fakeSupabaseAdmin.seed('projects', [{ id: 'ib-p1', tenant_id: tenantId, name: 'Op', status: 'Planning' }]);
    fakeSupabaseAdmin.seed('marches_entreprises', [{ id: 'ib-m1', tenant_id: tenantId, project_id: 'ib-p1', entreprise_nom: 'Dupont', revision_active: true }]);
    const created = await request(app).post('/api/situations').set(authHeader(token)).send({
      project_id: 'ib-p1', marche_id: 'ib-m1', montant_presente_ht: 10000, revision_coeff: 1.0271,
      revision_indices: [{ code: 'BT01', poids: 0.85, periode_demandee: '2026-12', periode: '2026-10', valeur: 139.3, periode_base: '2025-06', valeur_base: 135, statut: 'provisoire', dernier_connu: true, source: 'insee' }],
      revision_regularisation: [{ situation_id: 'x', numero: 1, coeff_provisoire: 1.02, coeff_definitif: 1.03, periode_ht: 5000, montant_ht: 50 }, { situation_id: 'y', numero: 2, coeff_provisoire: 1.02, coeff_definitif: 1.025, periode_ht: 2000, montant_ht: 10 }],
      revision_regularisation_ht: 99999,
    });
    expect(created.status).toBe(201);
    expect(created.body.revision_regularisation_ht).toBe(60);
    expect(created.body.revision_indices[0]).toMatchObject({ code: 'BT01', statut: 'provisoire' });
    const bad = await request(app).put(`/api/situations/${created.body.id}`).set(authHeader(token))
      .send({ revision_indices: [{ code: 'BT01', periode: '2026-10', valeur: -1, valeur_base: 135 }] });
    expect(bad.status).toBe(400);
  });

  it('refuse une formule de marché dont les poids ne font pas 1', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId);
    fakeSupabaseAdmin.seed('projects', [{ id: 'ib-p2', tenant_id: tenantId, name: 'Op', status: 'Planning' }]);
    const post = (formule: unknown) => request(app).post('/api/marches-entreprises').set(authHeader(token))
      .send({ project_id: 'ib-p2', entreprise_nom: 'Durand', revision_active: true, revision_formule: formule });
    expect((await post({ type: 'revision', mois_zero: '2025-06', fixe: 0.2, indices: [{ code: 'BT01', poids: 0.85 }] })).status).toBe(400);
    const ok = await post({ type: 'revision', mois_zero: '2025-06', fixe: 0.15, indices: [{ code: 'bt01', poids: 0.85 }] });
    expect(ok.status).toBe(201);
    expect(ok.body.revision_formule.indices[0].code).toBe('BT01');
  });
});

describe('Index BTP : synchronisation mensuelle', () => {
  const parution = new Date(Date.UTC(2027, 0, 15, 12, 30)); // 15 janvier 2027, après 12 h
  const veille = new Date(Date.UTC(2027, 0, 14, 18));

  it('attend la période M - 2 après la parution, M - 3 avant', () => {
    expect(periodeAttendue(parution)).toBe('2026-11');
    expect(periodeAttendue(veille)).toBe('2026-10');
  });

  it('synchronise une table vide tout de suite', () => {
    expect(synchronisationDue({ derniere_periode: null, dernier_essai: null }, veille)).toBe(true);
  });

  it('ne relit pas avant la parution, relit après', () => {
    const etat = { derniere_periode: '2026-10', dernier_essai: '2026-12-15T12:05:00Z' };
    expect(synchronisationDue(etat, veille)).toBe(false);
    expect(synchronisationDue(etat, parution)).toBe(true);
  });

  it("retente une parution en retard une fois par jour au plus", () => {
    const etat = { derniere_periode: '2026-10', dernier_essai: '2027-01-15T12:05:00Z' };
    expect(synchronisationDue(etat, new Date(Date.UTC(2027, 0, 15, 20)))).toBe(false);
    expect(synchronisationDue(etat, new Date(Date.UTC(2027, 0, 16, 12, 10)))).toBe(true);
    expect(synchronisationDue({ ...etat, derniere_periode: '2026-11' }, new Date(Date.UTC(2027, 0, 16, 12, 10)))).toBe(false);
  });

  it('lit le jour de parution et le coupe à 0', () => {
    expect(syncJour({} as any)).toBe(15);
    expect(syncJour({ INDEX_BTP_SYNC_JOUR: '0' } as any)).toBe(0);
    expect(syncJour({ INDEX_BTP_SYNC_JOUR: '40' } as any)).toBe(15);
    expect(synchronisationDue({ derniere_periode: null, dernier_essai: null }, parution, 0)).toBe(false);
  });
});
