import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { boampRecordToNotice, buildHistoryWhere, fetchBoampHistoryPage, fetchBoampRecord, loadBoampNotice, parseBoampReference } from '../server/awardNoticeBoamp';
import { parseAwardNoticeText } from '../server/awardNoticeParser';
import { AwardNoticeError } from '../server/awardNoticeStore';

const load = (name: string) => JSON.parse(readFileSync(join(__dirname, 'fixtures', name), 'utf8'));
const eforms = load('boamp-26-116815.json');
const legacy = load('boamp-21-55287.json');

describe('parseBoampReference', () => {
  it.each([
    ['https://www.boamp.fr/pages/avis/?q=idweb:%2226-116815%22', '26-116815'],
    ['https://www.boamp.fr/pages/avis/?q=idweb:26-116815', '26-116815'],
    ['https://boamp.fr/avis/detail/26-116815', '26-116815'],
    ['26-116815', '26-116815'],
    ['  idweb:"21-55287" ', '21-55287'],
  ])('lit %s', (input, expected) => {
    expect(parseBoampReference(input)).toBe(expected);
  });

  it.each([
    'https://exemple.fr/?q=idweb:26-116815',
    'https://boamp.fr.evil.com/idweb:26-116815',
    'pas un numéro',
    '',
  ])('refuse %s', input => {
    expect(parseBoampReference(input)).toBeNull();
  });

  it('refuse ce qui n\'est pas une chaîne', () => {
    expect(parseBoampReference(undefined)).toBeNull();
    expect(parseBoampReference(12)).toBeNull();
    expect(parseBoampReference('x'.repeat(700))).toBeNull();
  });
});

describe('avis eForms (26-116815)', () => {
  const notice = boampRecordToNotice(eforms);

  it('lit l\'acheteur, l\'objet et la procédure', () => {
    expect(notice.idweb).toBe('26-116815');
    expect(notice.noticeDate).toBe('2026-12-04');
    expect(notice.procedureId).toBe('dac29aeb-83f7-410d-ae1d-b65c99068810');
    expect(notice.internalId).toBe('DIT-2026005');
    expect(notice.cpv).toBe('71200000');
    expect(notice.buyer).toMatchObject({
      name: 'HUS-Etablissement support du GHT 10', city: 'Strasbourg', postalCode: '67091',
      legalForm: 'Organisme de droit public', activity: 'Santé', department: '67',
    });
    expect(notice.placeCity).toBe('Strasbourg');
    expect(notice.warnings).toEqual([]);
  });

  it('lit le lauréat, les offres et les critères', () => {
    expect(notice.winners).toHaveLength(1);
    expect(notice.winners[0]).toMatchObject({ name: 'Groupement GRABLI Architecture', city: 'Paris', postalCode: '75011', chosenDate: '2026-11-05', lot: 'LOT-0000' });
    expect(notice.offersReceived).toBe(4);
    expect(notice.smeOffers).toBe(3);
    expect(notice.criteria.map(c => [c.label, c.type, c.weight])).toEqual([
      ["Valeur technique de l'offre", 'Qualité', 65],
      ['Rapport qualité-prix', 'Qualité', 20],
      ['Méthodologie et organisation des travaux', 'Qualité', 10],
      ['Approche environnementale', 'Qualité', 5],
    ]);
  });

  it('découpe le groupement lauréat comme le fait la lecture du PDF', () => {
    expect(notice.groupMembers).toHaveLength(7);
    expect(notice.groupMembers[0]).toMatchObject({ name: 'Grabli Architecture Sasu', isMandataire: true, role: 'architecte' });
    const fromPdf = parseAwardNoticeText(readFileSync(join(__dirname, 'fixtures', 'avis-26-116815.txt'), 'utf8'));
    expect(notice.groupMembers.map(m => m.name)).toEqual(fromPdf.groupMembers.map(m => m.name));
    expect(notice.winners[0].name).toBe(fromPdf.winners[0].name);
    expect(notice.offersReceived).toBe(fromPdf.offersReceived);
    expect(notice.criteria.map(c => c.weight)).toEqual(fromPdf.criteria.map(c => c.weight));
  });
});

describe('avis au format ancien (21-55287)', () => {
  const notice = boampRecordToNotice(legacy);

  it('lit l\'acheteur, les titulaires et le nombre d\'offres', () => {
    expect(notice.idweb).toBe('21-55287');
    expect(notice.buyer.name).toBe('CAGrand Paris Sud Seine Essonne Sénart');
    expect(notice.buyer.postalCode).toBe('91054');
    expect(notice.title).toMatch(/^Maîtrise d'oeuvre pour les travaux d'enfouissement/);
    expect(notice.winners.map(w => w.name)).toEqual(["BUREAU D'ETUDES D'AMENAGEMENTS", 'ETUDIS AMENAGEMENT', 'InVARR']);
    expect(notice.winners[0]).toMatchObject({ postalCode: '91137', chosenDate: '2021-04-16' });
    expect(notice.offersReceived).toBe(13);
  });

  it('dit que le groupement n\'est pas détaillé', () => {
    expect(notice.groupMembers).toEqual([]);
    expect(notice.warnings.join(' ')).toMatch(/format ancien/);
  });
});

describe('cas limites', () => {
  it('refuse une annonce qui n\'est pas un avis de résultats', () => {
    expect(() => boampRecordToNotice({ ...eforms, nature: 'APPEL_OFFRE' })).toThrow(AwardNoticeError);
  });

  it('retombe sur les titulaires résumés quand le contenu détaillé est illisible', () => {
    const notice = boampRecordToNotice({ ...eforms, donnees: 'pas du json' });
    expect(notice.winners.map(w => w.name)).toEqual(['Groupement GRABLI Architecture']);
    expect(notice.buyer.name).toBe('HUS-Etablissement support du GHT 10');
    expect(notice.warnings.join(' ')).toMatch(/champs résumés/);
  });

  it('refuse un enregistrement vide', () => {
    expect(() => boampRecordToNotice({} as any)).toThrow(/introuvable/);
  });
});

describe('appels à l\'API', () => {
  it('interroge par numéro d\'annonce, jamais par texte libre', async () => {
    const calls: any[] = [];
    const get = async (_url: string, params: any) => { calls.push(params); return { results: [eforms] }; };
    const notice = await loadBoampNotice('https://www.boamp.fr/pages/avis/?q=idweb:%2226-116815%22', get);
    expect(notice.idweb).toBe('26-116815');
    expect(calls[0]).toEqual({ where: 'idweb="26-116815"', limit: 1 });
    await expect(fetchBoampRecord('26-1" OR 1=1', get)).rejects.toThrow(/invalide/);
  });

  it('dit « introuvable » quand le BOAMP ne connaît pas le numéro', async () => {
    await expect(loadBoampNotice('99-1', async () => ({ results: [] }))).rejects.toMatchObject({ status: 404 });
  });

  it('traduit une panne ou une limite de requêtes en message clair', async () => {
    const down = async () => { throw Object.assign(new Error('boom'), { response: { status: 500 } }); };
    const limited = async () => { throw Object.assign(new Error('429'), { response: { status: 429 } }); };
    await expect(loadBoampNotice('26-116815', down)).rejects.toMatchObject({ status: 502 });
    await expect(loadBoampNotice('26-116815', limited)).rejects.toMatchObject({ status: 503 });
  });

  it('construit la requête d\'historique : résultats de maîtrise d\'œuvre, période, département', () => {
    expect(buildHistoryWhere({ from: '2025-01-01', to: '2025-12-31' }))
      .toBe('nature="ATTRIBUTION" AND descripteur_code="197" AND dateparution>="2025-01-01" AND dateparution<="2025-12-31"');
    expect(buildHistoryWhere({ from: '2025-01-01', to: '2025-12-31', department: '54' })).toMatch(/code_departement="54"$/);
  });

  it('borne la page demandée', async () => {
    let seen: any;
    const get = async (_u: string, params: any) => { seen = params; return { results: [eforms], total_count: 1 }; };
    const page = await fetchBoampHistoryPage({ from: '2025-01-01', to: '2025-12-31', limit: 5000, offset: -3 }, get);
    expect(seen).toMatchObject({ limit: 100, offset: 0, order_by: 'dateparution, idweb' });
    expect(page.total).toBe(1);
  });
});
