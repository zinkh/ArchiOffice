// Mail de contact : lecture dans les avis BOAMP et TED et dans le texte d'une annonce RSS, reprise et conversion.
import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';
import { contactEmailOf, mapBoampRecord } from '../server/tenderBoampConnector';
import { mapTedNotice } from '../server/tenderTedConnector';
import { backfillNoticeFields } from '../server/tenderNoticeBackfill';
import { dedupBuyerKey, dedupTitleKey } from '../server/tenderDedup';
import { contactEmailInText, normalizeContactEmail } from '../shared/contactEmail';

const source = { id: 'src-1', tenant_id: 'tenant-1' };
const id = (value: string) => ({ 'cac:PartyIdentification': { 'cbc:ID': { '@schemeName': 'organization', '#text': value } } });
const company = (value: string, mail: string) => ({ 'efac:Company': { ...id(value), 'cac:Contact': { 'cbc:ElectronicMail': mail } } });
const eforms = (organizations: object[], infoParty?: string) => ({ donnees: JSON.stringify({ EFORMS: { ContractNotice: {
  'ext:UBLExtensions': { 'ext:UBLExtension': { 'ext:ExtensionContent': { 'efext:EformsExtension': { 'efac:Organizations': { 'efac:Organization': organizations } } } } },
  'cac:ContractingParty': { 'cac:Party': { ...id('ORG-0002'), 'cac:ServiceProviderParty': { 'cac:Party': id('ORG-0001') } } },
  'cac:ProcurementProjectLot': { 'cac:TenderingTerms': {
    ...(infoParty ? { 'cac:AdditionalInformationParty': id(infoParty) } : {}),
    'cac:AppealTerms': { 'cac:AppealReceiverParty': id('ORG-0004') },
  } },
} } }) });
const PLATFORM = company('ORG-0001', 'publications-joue@aws-france.com');
const COURT = company('ORG-0004', 'greffe.ta-nancy@juradm.fr');

describe('contactEmailOf (BOAMP)', () => {
  it('prend le point de contact pour les renseignements, puis l\'acheteur', () => {
    const organizations = [PLATFORM, company('ORG-0002', 'mairie@ville.fr'), company('ORG-0003', 'marches@ville.fr'), COURT];
    expect(contactEmailOf(eforms(organizations, 'ORG-0003'))).toBe('marches@ville.fr');
    expect(contactEmailOf(eforms(organizations))).toBe('mairie@ville.fr');
    expect(mapBoampRecord({ idweb: '26-1', ...eforms(organizations) }, source).contact_email).toBe('mairie@ville.fr');
  });

  it('ne retient ni la plateforme ni le tribunal', () => {
    expect(contactEmailOf(eforms([PLATFORM, company('ORG-0002', 'correspondre@aws-france.com'), COURT]))).toBeNull();
  });

  it('lit les avis nationaux et les anciens avis MAPA', () => {
    const national = (communication: object) => ({ donnees: JSON.stringify({ FNSimple: { initial: { communication } } }) });
    expect(contactEmailOf(national({ nomContact: 'Service achats', adresseMailContact: 'achats@ville.fr' }))).toBe('achats@ville.fr');
    expect(contactEmailOf(national({ nomContact: 'pam@port.fr' }))).toBe('pam@port.fr');
    expect(contactEmailOf({ donnees: JSON.stringify({ MAPA: { organisme: { coord: { mel: 'a@musee.fr' } } } }) })).toBe('a@musee.fr');
    expect(contactEmailOf({ donnees: 'illisible' })).toBeNull();
  });
});

describe('TED et texte libre', () => {
  it('préfère le contact pour les renseignements à celui de l\'acheteur', () => {
    expect(mapTedNotice({ 'organisation-email-addinfo-lot': ['marches@colmar.fr'], 'buyer-email': ['mairie@colmar.fr'] }, source).contact_email).toBe('marches@colmar.fr');
    expect(mapTedNotice({ 'buyer-email': ['correspondre@aws-france.com', 'a.b@metropole.fr'] }, source).contact_email).toBe('a.b@metropole.fr');
    expect(mapTedNotice({}, source).contact_email).toBeNull();
  });

  it('trouve l\'adresse dans une annonce, celle du contact d\'abord', () => {
    expect(contactEmailInText('Courriel : mairie@biesheim.fr. MAPA 04')).toBe('mairie@biesheim.fr');
    expect(contactEmailInText('achats@arte.tv Adresse mail du contact : s.gardon@habitat-humanisme.org Section 3')).toBe('s.gardon@habitat-humanisme.org');
  });

  it('écarte une adresse coupée, un faux positif et un robot', () => {
    expect(contactEmailInText('contact marches@ville-metz.co...')).toBeNull();
    expect(contactEmailInText('contact marches@ville.metz.fr...')).toBeNull();
    expect(contactEmailInText('couverture en ardoise éternit@amiantée ;')).toBeNull();
    expect(normalizeContactEmail('nepasrepondre@grandest.fr')).toBeNull();
    expect(normalizeContactEmail('a@b.fr\nBcc: c@d.fr')).toBeNull();
    expect(contactEmailInText(null)).toBeNull();
  });
});

describe('reprise et conversion', () => {
  let app: Express;
  beforeAll(async () => { app = await getTestApp(); });

  it('complète une annonce RSS et son appel d\'offres sans remplacer un mail présent', async () => {
    const tenantId = makeTenant();
    const title = 'Réhabilitation de la salle des fêtes';
    const keys = { dedup_key: dedupTitleKey(title), dedup_buyer: dedupBuyerKey('Commune M') };
    fakeSupabaseAdmin.seed('tender_rss_matches', ['mail-a', 'mail-b'].map(tid => ({
      id: `m-${tid}`, tenant_id: tenantId, source_id: 'src-rss', guid: tid, title, tender_id: tid, ...keys, dce_url: null, contact_email: null,
    })));
    fakeSupabaseAdmin.seed('tenders', [
      { id: 'mail-a', tenant_id: tenantId, title, client: 'C', contact_email: null },
      { id: 'mail-b', tenant_id: tenantId, title, client: 'C', contact_email: 'deja@ville.fr' },
    ]);
    await backfillNoticeFields(fakeSupabaseAdmin, tenantId, [{ source_id: 'src-boamp', guid: '26-9', title, ...keys, contact_email: 'marches@ville.fr' }]);
    const mail = (tid: string) => fakeSupabaseAdmin.getTable('tenders').find((x: any) => x.id === tid)?.contact_email;
    expect(mail('mail-a')).toBe('marches@ville.fr');
    expect(mail('mail-b')).toBe('deja@ville.fr');
  });

  it('copie le mail à la conversion, et PUT /api/tenders/:id ne l\'efface pas', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId);
    fakeSupabaseAdmin.seed('tender_rss_matches', [{ id: 'm-mail-conv', tenant_id: tenantId, title: 'École', status: 'new', contact_email: 'marches@ville.fr' }]);
    const res = await request(app).post('/api/tender-rss-matches/m-mail-conv/convert').set(authHeader(token));
    expect(res.status).toBe(201);
    const put = await request(app).put(`/api/tenders/${res.body.id}`).set(authHeader(token)).send({ title: 'École', client: 'C', submission_deadline: '', status: 'Draft' });
    expect(put.body.contact_email).toBe('marches@ville.fr');
  });
});
