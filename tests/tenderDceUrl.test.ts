// Adresse du DCE : lecture dans les avis BOAMP et TED, reprise sur les annonces déjà en base,
// conversion en appel d'offres et saisie à la main.
import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';
import { dceUrlOf, mapBoampRecord } from '../server/tenderBoampConnector';
import { mapTedNotice } from '../server/tenderTedConnector';
import { backfillNoticeFields } from '../server/tenderNoticeBackfill';
import { dedupBuyerKey, dedupTitleKey } from '../server/tenderDedup';
import { firstDceUrl, isPlatformHome } from '../shared/dceUrl';

const AWS = 'https://www.marches-publics.info/mpiaws/index.cfm?fuseaction=dematEnt.login&type=DCE&IDM=1920188';
const source = { id: 'src-1', tenant_id: 'tenant-1' };

const lot = (uri: string) => ({ 'cac:TenderingTerms': {
  'cac:CallForTendersDocumentReference': { 'cbc:ID': '1', 'cac:Attachment': { 'cac:ExternalReference': { 'cbc:URI': uri } } },
} });
const eforms = (extra: object) => ({ donnees: JSON.stringify({ EFORMS: { ContractNotice: extra } }) });
const national = (communication: object) => ({ donnees: JSON.stringify({ FNSimple: { initial: { communication } } }) });

describe('dceUrlOf (BOAMP)', () => {
  it('lit les documents de la consultation d\'un avis européen et décode « &amp; »', () => {
    const record = eforms({
      'cac:ContractingParty': { 'cbc:BuyerProfileURI': 'https://profil.example.fr' },
      'cac:ProcurementProjectLot': [lot(AWS.replace(/&/g, '&amp;')), lot('https://autre.example.fr/2')],
    });
    expect(dceUrlOf(record)).toBe(AWS);
    expect(mapBoampRecord({ idweb: '26-1', objet: 'Objet', ...record }, source).dce_url).toBe(AWS);
  });

  it('préfère urlDocConsul au profil d\'acheteur dans un avis national', () => {
    expect(dceUrlOf(national({ urlProfilAch: 'https://profil.example.fr/', urlDocConsul: AWS }))).toBe(AWS);
  });

  it('se rabat sur le profil d\'acheteur, y compris celui d\'un ancien avis MAPA', () => {
    expect(dceUrlOf(national({ urlProfilAch: 'https://www.achatpublic.com/x?id=1' }))).toBe('https://www.achatpublic.com/x?id=1');
    expect(dceUrlOf({ donnees: JSON.stringify({ MAPA: { organisme: { urlProfilAcheteur: 'https://marches.example.fr/a' } } }) })).toBe('https://marches.example.fr/a');
  });

  it('rend null sans adresse exploitable', () => {
    expect(dceUrlOf({})).toBeNull();
    expect(dceUrlOf({ donnees: 'illisible' })).toBeNull();
    expect(dceUrlOf(national({ urlDocConsul: 'javascript:alert(1)' }))).toBeNull();
  });
});

describe('adresse du DCE (TED et helpers)', () => {
  it('lit document-url-lot, à défaut buyer-profile', () => {
    expect(mapTedNotice({ 'document-url-lot': [AWS.replace(/&/g, '&amp;'), AWS], 'buyer-profile': ['https://p.example.fr'] }, source).dce_url).toBe(AWS);
    expect(mapTedNotice({ 'buyer-profile': ['https://p.example.fr'] }, source).dce_url).toBe('https://p.example.fr/');
    expect(mapTedNotice({}, source).dce_url).toBeNull();
  });

  it('passe les candidats inexploitables et reconnaît l\'accueil d\'une plateforme', () => {
    expect(firstDceUrl([null, 'DOC-1', '', AWS])).toBe(AWS);
    expect(isPlatformHome('https://www.marches-securises.fr/')).toBe(true);
    expect(isPlatformHome('https://www.marches-publics.gouv.fr/entreprise')).toBe(true);
    expect(isPlatformHome(AWS)).toBe(false);
    expect(isPlatformHome('https://www.marches-publics.gouv.fr/?page=x&id=1')).toBe(false);
  });
});

describe('backfillNoticeFields', () => {
  const row = (guid: string, title: string, buyer: string | null, dce_url: string | null) => ({
    source_id: 'src-boamp', guid, title, dedup_key: dedupTitleKey(title), dedup_buyer: dedupBuyerKey(buyer), dce_url,
  });
  const tender = (tenantId: string, id: string) => fakeSupabaseAdmin.getTable('tenders').find((t: any) => t.id === id && t.tenant_id === tenantId);
  const seed = (tenantId: string, id: string, title: string, buyer: string | null, dce_url: string | null = null) => {
    fakeSupabaseAdmin.seed('tender_rss_matches', [{
      id: `m-${id}`, tenant_id: tenantId, source_id: 'src-rss', guid: `g-${id}`, title, tender_id: id,
      dedup_key: dedupTitleKey(title), dedup_buyer: dedupBuyerKey(buyer), dce_url: null,
    }]);
    fakeSupabaseAdmin.seed('tenders', [{ id, tenant_id: tenantId, title, client: 'C', dce_url }]);
  };

  it('complète une annonce RSS et son appel d\'offres depuis l\'avis BOAMP du même acheteur', async () => {
    const tenantId = makeTenant();
    seed(tenantId, 'dce-a', 'Réhabilitation de l\'école A', 'Commune A');
    await backfillNoticeFields(fakeSupabaseAdmin, tenantId, [row('26-1', 'Réhabilitation de l\'école A', 'Commune A', AWS)]);
    expect(fakeSupabaseAdmin.getTable('tender_rss_matches').find((m: any) => m.id === 'm-dce-a')?.dce_url).toBe(AWS);
    expect(tender(tenantId, 'dce-a')?.dce_url).toBe(AWS);
  });

  it('ne remplace pas une adresse saisie et ne touche pas un autre cabinet', async () => {
    const tenantId = makeTenant();
    const other = makeTenant();
    seed(tenantId, 'dce-b', 'Extension de la mairie B', 'Commune B', 'https://saisie.example.fr/');
    seed(other, 'dce-c', 'Extension de la mairie B', 'Commune B');
    await backfillNoticeFields(fakeSupabaseAdmin, tenantId, [row('26-2', 'Extension de la mairie B', 'Commune B', AWS)]);
    expect(tender(tenantId, 'dce-b')?.dce_url).toBe('https://saisie.example.fr/');
    expect(tender(other, 'dce-c')?.dce_url).toBeNull();
  });

  it('ne devine pas entre deux acheteurs, ni quand un titre court n\'a pas d\'acheteur connu', async () => {
    const tenantId = makeTenant();
    seed(tenantId, 'dce-d', 'Construction d\'un groupe scolaire et d\'un périscolaire', null);
    seed(tenantId, 'dce-e', 'Maîtrise d\'œuvre', null);
    await backfillNoticeFields(fakeSupabaseAdmin, tenantId, [
      row('26-3', 'Construction d\'un groupe scolaire et d\'un périscolaire', 'Commune D', AWS),
      row('26-4', 'Construction d\'un groupe scolaire et d\'un périscolaire', 'Commune E', 'https://autre.example.fr/1'),
      row('26-5', 'Maîtrise d\'œuvre', 'Commune F', AWS),
    ]);
    expect(tender(tenantId, 'dce-d')?.dce_url).toBeNull();
    expect(tender(tenantId, 'dce-e')?.dce_url).toBeNull();
  });
});

describe('routes', () => {
  let app: Express;
  beforeAll(async () => { app = await getTestApp(); });

  it('copie l\'adresse à la conversion, et PUT /api/tenders/:id ne l\'efface pas', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId);
    fakeSupabaseAdmin.seed('tender_rss_matches', [{ id: 'm-dce-conv', tenant_id: tenantId, title: 'École', status: 'new', dce_url: AWS }]);
    const res = await request(app).post('/api/tender-rss-matches/m-dce-conv/convert').set(authHeader(token));
    expect(res.status).toBe(201);
    const put = await request(app).put(`/api/tenders/${res.body.id}`).set(authHeader(token)).send({ title: 'École', client: 'C', submission_deadline: '', status: 'Draft' });
    expect(put.status).toBe(200);
    expect(put.body.dce_url).toBe(AWS);
  });

  it('enregistre, efface et refuse une adresse invalide ou un autre cabinet', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId);
    const stranger = makeUser(makeTenant());
    fakeSupabaseAdmin.seed('tenders', [{ id: 'dce-put', tenant_id: tenantId, title: 'École', client: 'C' }]);
    const put = (body: object, as = token) => request(app).put('/api/tenders/dce-put/dce-url').set(authHeader(as)).send(body);
    expect((await put({ dce_url: 'www.marches-securises.fr/x' })).body).toEqual({ dce_url: 'https://www.marches-securises.fr/x' });
    expect((await put({ dce_url: 'javascript:alert(1)' })).status).toBe(400);
    expect((await put({})).status).toBe(400);
    expect((await put({ dce_url: '' }, stranger.token)).status).toBe(404);
    expect((await put({ dce_url: '' })).body).toEqual({ dce_url: null });
  });
});
