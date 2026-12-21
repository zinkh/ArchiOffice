import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';
import { isRejectionLetter, parseRejectionLetter, sanitizeRejectionLetter } from '../shared/rejectionLetter';
import { compareCompetitorFees, deducePriceWeight, lowestPrice, priceForPoints } from '../shared/competitorFees';
import { detectPriceRule } from '../shared/priceRuleFromRc';

// Texte OCR réel d'un courrier scanné (page tournée), avec ses erreurs (« 4¢me », « Noe globale »).
const ocrText = readFileSync(join(__dirname, 'fixtures', 'courrier-non-retenu-ocr.txt'), 'utf8');
const boampText = readFileSync(join(__dirname, 'fixtures', 'avis-26-116815.txt'), 'utf8');

describe('lecture du courrier de non-retenue', () => {
  it('reconnaît le courrier et pas un avis du BOAMP', () => {
    expect(isRejectionLetter(ocrText)).toBe(true);
    expect(isRejectionLetter(boampText)).toBe(false);
  });

  it('lit rang, notes, attributaire et dates malgré les erreurs d\'OCR', () => {
    const l = parseRejectionLetter(ocrText);
    expect(l.rank).toBe(4);
    expect(l.offersCount).toBe(4);
    expect(l.buyer).toBe('SAREMM');
    expect(l.operation).toContain('ZAC POLE SANTE INNOVATION DE MERCY');
    expect(l.subject).toBe("Mission de maîtrise d'œuvre");
    expect(l.letterDate).toBe('2026-12-21');
    expect(l.signableFrom).toBe('2027-01-04');
    expect(l.standstillDays).toBe(11);
    const self = l.candidates.find(c => c.isSelf)!;
    expect(self.scores.map(s => [s.kind, s.points])).toEqual([['technique', 46.5], ['prix', 24]]);
    expect(self.total).toBe(70.5);
    const winner = l.candidates.find(c => c.isWinner)!;
    expect(winner.name).toBe('LOLLIER INGENIERIES / GREENOBYLER / ATELIER E+M');
    expect(winner.members).toEqual(['LOLLIER INGENIERIES', 'GREENOBYLER', 'ATELIER E+M']);
    expect(winner.scores.map(s => s.points)).toEqual([60, 27.1]);
    expect(winner.total).toBe(87.1);
    expect(l.warnings).toEqual([]);
  });

  it('lit aussi la forme « Critère : note / max » et signale une note globale incohérente', () => {
    const text = `Objet : Mission de maîtrise d'œuvre\nVotre candidature n'a pas été retenue. Votre offre est classée 2e sur 3.\nVotre offre a obtenu :\nValeur technique : 50 / 60\nPrix : 30 / 40\nNote finale : 82\nL'attributaire du marché est la société ARCHI SUD qui a obtenu :\nValeur technique : 55 / 60\nPrix : 31 / 40\nNote finale : 86`;
    const l = parseRejectionLetter(text);
    expect(l.rank).toBe(2);
    expect(l.offersCount).toBe(3);
    expect(l.criteria).toEqual([{ label: 'Valeur technique', kind: 'technique', max: 60 }, { label: 'Prix', kind: 'prix', max: 40 }]);
    expect(l.candidates.find(c => c.isWinner)!.name).toBe('ARCHI SUD');
    expect(l.warnings.some(w => w.includes('ne correspond pas'))).toBe(true);
    expect(deducePriceWeight(l)).toEqual({ weight: 40, source: 'courrier' });
  });

  it('écarte un courrier mal formé renvoyé par le navigateur', () => {
    expect(sanitizeRejectionLetter(null)).toBeNull();
    expect(sanitizeRejectionLetter({ candidates: 'x' })).toBeNull();
    expect(sanitizeRejectionLetter({ candidates: [{ isSelf: true }, { isSelf: true }] })).toBeNull();
    const ok = sanitizeRejectionLetter({ ...parseRejectionLetter(ocrText), candidates: [{ isSelf: true, scores: [{ criterion: 'prix', kind: 'prix', points: 9999 }] }] })!;
    expect(ok.candidates[0].scores[0].points).toBe(0);
  });
});

describe('honoraires des concurrents d\'après leur note de prix', () => {
  const letter = parseRejectionLetter(ocrText);

  it('déduit la note maximale du prix (100 − 60) et le dit', () => {
    expect(deducePriceWeight(letter)).toEqual({ weight: 40, source: 'deduite' });
    expect(deducePriceWeight(letter, [{ label: 'Prix des prestations', weight_pct: 30 }])).toEqual({ weight: 30, source: 'appel_offres' });
  });

  it('formule proportionnelle : moins-disant, attributaire et écart', () => {
    const c = compareCompetitorFees({ letter, ourFee: 100000, weight: 40, formula: 'proportionnelle', constructionCost: 1_000_000 });
    expect(c.lowest).toBe(60000);
    const winner = c.rows.find(r => r.isWinner)!;
    expect(winner.fee).toBe(88561); // 60 000 × 40 / 27,1
    expect(winner.deltaPct).toBe(-11.44);
    expect(winner.rate).toBe(8.86);
    const lowest = c.rows.find(r => r.isLowestUnnamed)!;
    expect(lowest.fee).toBe(60000);
    expect(c.toWin).toMatchObject({ techGap: 13.5, neededPricePoints: 40.6, reachableByPrice: false, neededFee: null });
  });

  it('formule linéaire : mêmes notes, autres montants', () => {
    expect(lowestPrice('lineaire', 40, 100000, 24)).toBeCloseTo(71428.57, 1);
    expect(priceForPoints('lineaire', 40, 71428.57, 27.1)).toBeCloseTo(94464.3, 0);
    const c = compareCompetitorFees({ letter, ourFee: 100000, weight: 40, formula: 'lineaire' });
    expect(c.rows.find(r => r.isWinner)!.fee).toBe(94464);
  });

  it('dit ce qu\'il fallait en prix quand c\'était atteignable', () => {
    const close = parseRejectionLetter(ocrText.replace('46,5 points', '55 points').replace('Note globale de 70.5', 'Note globale de 79'));
    const c = compareCompetitorFees({ letter: close, ourFee: 100000, weight: 40, formula: 'proportionnelle' });
    expect(c.toWin).toMatchObject({ neededPricePoints: 32.1, reachableByPrice: true, neededFee: 74766, neededDiscountPct: 25.23 });
  });

  it('sans montant de l\'offre : aucune estimation, un avertissement', () => {
    const c = compareCompetitorFees({ letter, ourFee: 0, weight: 40, formula: 'proportionnelle' });
    expect(c.lowest).toBeNull();
    expect(c.rows.find(r => r.isWinner)!.fee).toBeNull();
    expect(c.warnings.length).toBe(1);
  });
});

describe('routes du courrier de non-retenue', () => {
  let app: Express;
  beforeAll(async () => { app = await getTestApp(); });

  it('l\'écran de la veille reconnaît le courrier au lieu d\'un « avis sans titre »', async () => {
    const tenantId = makeTenant({ plan: 'enterprise' });
    const { token } = makeUser(tenantId);
    const preview = await request(app).post('/api/award-notices/preview').set(authHeader(token)).send({ text: ocrText });
    expect(preview.status).toBe(200);
    expect(preview.body.kind).toBe('rejection_letter');
    expect(preview.body.letter.rank).toBe(4);
    const before = fakeSupabaseAdmin.getTable('award_notices').length;
    const imp = await request(app).post('/api/award-notices/import').set(authHeader(token)).send({ text: ocrText });
    expect(imp.status).toBe(400);
    expect(imp.body.code).toBe('REJECTION_LETTER');
    expect(fakeSupabaseAdmin.getTable('award_notices').length).toBe(before);
  });

  it('lit le courrier puis l\'enregistre sur l\'appel d\'offres du cabinet, sans doublon d\'attributaire', async () => {
    const tenantId = makeTenant({ plan: 'pro' });
    const { token } = makeUser(tenantId);
    fakeSupabaseAdmin.seed('tenders', [{ id: 'ao-mercy', tenant_id: tenantId, title: 'Pôle santé Mercy', client: 'SAREMM', status: 'Submitted', value: 100000, construction_cost: 1000000, submission_deadline: '2026-11-01' }]);
    const parsed = await request(app).post('/api/tenders/rejection-letter/parse').set(authHeader(token)).send({ text: ocrText });
    expect(parsed.status).toBe(200);
    const body = { letter: parsed.body.letter, price_weight: 40, formula: 'proportionnelle' };
    const saved = await request(app).put('/api/tenders/ao-mercy/rejection-letter').set(authHeader(token)).send(body);
    expect(saved.status).toBe(200);
    expect(saved.body.status).toBe('Lost');
    expect(saved.body.resultat_consultation.our_fee).toBe(100000);
    expect(saved.body.resultat_consultation.comparison.rows.find((r: any) => r.isWinner).fee).toBe(88561);
    await request(app).put('/api/tenders/ao-mercy/rejection-letter').set(authHeader(token)).send(body);
    const competitors = fakeSupabaseAdmin.getTable('tender_competitors').filter((c: any) => c.tender_id === 'ao-mercy');
    expect(competitors).toHaveLength(1);
    expect(competitors[0]).toMatchObject({ outcome: 'laureat', tenant_id: tenantId });
    expect(competitors[0].info).toContain('88');
  });

  it('refuse l\'appel d\'offres d\'un autre cabinet et une note maximale invalide', async () => {
    const other = makeTenant({ plan: 'pro' });
    fakeSupabaseAdmin.seed('tenders', [{ id: 'ao-autre', tenant_id: other, title: 'x', client: 'y', status: 'Draft', value: 1, submission_deadline: '2026-01-01' }]);
    const tenantId = makeTenant({ plan: 'pro' });
    const { token } = makeUser(tenantId);
    const letter = parseRejectionLetter(ocrText);
    const foreign = await request(app).put('/api/tenders/ao-autre/rejection-letter').set(authHeader(token)).send({ letter, price_weight: 40 });
    expect(foreign.status).toBe(404);
    fakeSupabaseAdmin.seed('tenders', [{ id: 'ao-mien', tenant_id: tenantId, title: 'x', client: 'y', status: 'Draft', value: 1, submission_deadline: '2026-01-01' }]);
    const bad = await request(app).put('/api/tenders/ao-mien/rejection-letter').set(authHeader(token)).send({ letter, price_weight: 0 });
    expect(bad.status).toBe(400);
  });
});

describe('formule de notation du prix lue dans le règlement de consultation', () => {
  it('reconnaît la formule proportionnelle et la pondération', () => {
    const r = detectPriceRule("Article 7 - Jugement des offres\nCritère n°1 : Valeur technique (60 %)\nCritère n°2 : Prix des prestations (40 %)\nLa note prix sera calculée selon la formule suivante :\nNote = 40 x (Pmin / P)\navec Pmin le prix de l'offre la plus basse.");
    expect(r).toMatchObject({ formula: 'proportionnelle', formulaExcerpt: 'Note = 40 x (Pmin / P)', weight: 40, unsupported: null });
  });
  it('reconnaît la formule en toutes lettres et la formule linéaire', () => {
    expect(detectPriceRule('Prix : 30 points. Note du candidat = 30 × (offre la moins-disante / offre analysée)')).toMatchObject({ formula: 'proportionnelle', weight: 30 });
    expect(detectPriceRule('- 40 % : le prix\nNote prix = 40 × [1 − (P − Pmin) / Pmin]')).toMatchObject({ formula: 'lineaire', weight: 40 });
  });
  it('signale une formule non calculable et ne devine rien sans formule', () => {
    const avg = detectPriceRule("Le critère prix (40 %) est noté selon l'écart à la moyenne des offres : note = 40 - (P - prix moyen)/prix moyen.");
    expect(avg.formula).toBeNull();
    expect(avg.unsupported).toContain('moyenne');
    expect(detectPriceRule('Critères : valeur technique 60 points ; prix 40 points.')).toMatchObject({ formula: null, weight: 40, unsupported: null });
    expect(detectPriceRule('')).toMatchObject({ formula: null, weight: null });
  });

  it('route : lit un règlement déposé, et dit quand l\'appel d\'offres n\'a pas de DCE', async () => {
    const app = await getTestApp();
    const tenantId = makeTenant({ plan: 'pro' });
    const { token } = makeUser(tenantId);
    const file = await request(app).post('/api/tenders/rejection-letter/price-rule').set(authHeader(token))
      .attach('file', Buffer.from('Prix des prestations (40 %)\nNote = 40 x (Pmin / P)'), { filename: 'RC.txt', contentType: 'text/plain' });
    expect(file.status).toBe(200);
    expect(file.body.rule).toMatchObject({ formula: 'proportionnelle', weight: 40 });
    fakeSupabaseAdmin.seed('tenders', [{ id: 'ao-sans-dce', tenant_id: tenantId, title: 'x', client: 'y', status: 'Draft', value: 1, submission_deadline: '2026-01-01' }]);
    const none = await request(app).post('/api/tenders/rejection-letter/price-rule').set(authHeader(token)).send({ tender_id: 'ao-sans-dce' });
    expect(none.status).toBe(200);
    expect(none.body).toMatchObject({ rule: null, reason: 'NO_DCE' });
    const foreign = makeTenant({ plan: 'pro' });
    fakeSupabaseAdmin.seed('tenders', [{ id: 'ao-etranger', tenant_id: foreign, title: 'x', client: 'y', status: 'Draft', value: 1, submission_deadline: '2026-01-01' }]);
    const denied = await request(app).post('/api/tenders/rejection-letter/price-rule').set(authHeader(token)).send({ tender_id: 'ao-etranger' });
    expect(denied.status).toBe(404);
  });
});
