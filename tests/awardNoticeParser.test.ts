import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  classifyGroupMember,
  normalizeCompanyName,
  parseAwardNoticeText,
  parseGroupMembers,
} from '../server/awardNoticeParser';

const fixture = readFileSync(join(__dirname, 'fixtures', 'avis-26-116815.txt'), 'utf8');

describe('parseAwardNoticeText (avis 26-116815)', () => {
  const notice = parseAwardNoticeText(fixture);

  it('lit l\'identification de l\'avis', () => {
    expect(notice.idweb).toBe('26-116815');
    expect(notice.noticeType).toBe('Avis de résultats de concours');
    expect(notice.noticeDate).toBe('2026-12-02');
    expect(notice.procedureId).toBe('dac29aeb-83f7-410d-ae1d-b65c99068810');
    expect(notice.internalId).toBe('DIT-2026005');
    expect(notice.procedureType).toBe('Ouverte');
  });

  it('lit l\'acheteur et le lieu', () => {
    expect(notice.buyer.name).toBe('HUS-Etablissement support du GHT 10');
    expect(notice.buyer.activity).toBe('Santé');
    expect(notice.buyer.city).toBe('Strasbourg');
    expect(notice.buyer.postalCode).toBe('67091');
    expect(notice.buyer.department).toBe('67');
    expect(notice.title).toMatch(/^Concours de maitrise d'oeuvre .* de Strasbourg$/);
    expect(notice.cpv).toBe('71200000');
    expect(notice.nuts).toBe('FRF11');
    expect(notice.placeCity).toBe('Strasbourg');
    expect(notice.placePostalCode).toBe('67000');
  });

  it('lit les critères pondérés, somme 100', () => {
    expect(notice.criteria.map(c => [c.label, c.weight])).toEqual([
      ['Valeur technique de l\'offre', 65],
      ['Rapport qualité-prix', 20],
      ['Méthodologie et organisation des travaux', 10],
      ['Approche environnementale', 5],
    ]);
    expect(notice.warnings).toEqual([]);
  });

  it('lit le lauréat, ses coordonnées et la date de choix', () => {
    expect(notice.winners).toHaveLength(1);
    const w = notice.winners[0];
    expect(w.name).toBe('Groupement GRABLI Architecture');
    expect(w.offerId).toBe('TEN-0001');
    expect(w.lot).toBe('LOT-0000');
    expect(w.chosenDate).toBe('2026-11-05');
    expect(w.city).toBe('Paris');
    expect(w.postalCode).toBe('75011');
    expect(w.registration).toBe('1794164-1-0-1');
    expect(w.size).toBe('Micro, petite ou moyenne');
  });

  it('lit le nombre d\'offres et de PME', () => {
    expect(notice.offersReceived).toBe(4);
    expect(notice.smeOffers).toBe(3);
  });

  it('découpe le groupement lauréat avec mandataire et rôles', () => {
    expect(notice.groupMembers.map(m => m.name)).toEqual([
      'Grabli Architecture Sasu',
      'Toa Architectes Associés',
      'Egis Industrie Et Process',
      'Egis Bâtiments Nord Est',
      '2bconcept Consulting',
      'Acoustb',
      'Atelier Gregory Tissot Sarl',
    ]);
    expect(notice.groupMembers[0].isMandataire).toBe(true);
    expect(notice.groupMembers.filter(m => m.isMandataire)).toHaveLength(1);
    expect(notice.groupMembers[0].role).toBe('architecte');
    expect(notice.groupMembers[2].role).toBe('bet');
    expect(notice.groupMembers[5].role).toBe('acoustique');
  });
});

describe('parseAwardNoticeText : cas limites', () => {
  it('signale un texte sans avis reconnaissable au lieu de produire des données vides', () => {
    const notice = parseAwardNoticeText('Bonjour, ceci n\'est pas un avis.');
    expect(notice.idweb).toBeNull();
    expect(notice.winners).toEqual([]);
    expect(notice.warnings.length).toBeGreaterThan(0);
  });

  it('signale des pondérations dont la somme n\'est pas 100', () => {
    const text = [
      'Annonce n° 26-1', 'Section 5 - Lot',
      'Critère :', 'Description : Prix', 'Nombre critère d’attribution : 40',
      'Critère :', 'Description : Technique', 'Nombre critère d’attribution : 40',
    ].join('\n');
    expect(parseAwardNoticeText(text).warnings.join(' ')).toMatch(/pondérations/i);
  });
});

describe('parseGroupMembers', () => {
  it('ne coupe pas un nom contenant « Et »', () => {
    const members = parseGroupMembers('Le groupement lauréat est composé des membres suivants : A Architectes (mandataire), Egis Industrie Et Process');
    expect(members.map(m => m.name)).toEqual(['A Architectes', 'Egis Industrie Et Process']);
  });

  it('rend une liste vide sans phrase de groupement', () => {
    expect(parseGroupMembers('Cf. les documents')).toEqual([]);
    expect(parseGroupMembers(null)).toEqual([]);
  });
});

describe('classifyGroupMember', () => {
  it.each([
    ['Acoustb', 'acoustique'],
    ['Atelier Gregory Tissot Sarl', 'architecte'],
    ['Egis Bâtiments Nord Est', 'bet'],
    ['Cabinet Martin Économiste de la construction', 'economie'],
    ['Paysages & Co paysagiste', 'paysage'],
    ['Dupont SAS', 'autre'],
  ])('%s -> %s', (name, role) => {
    expect(classifyGroupMember(name)).toBe(role);
  });
});

describe('normalizeCompanyName', () => {
  it('ignore casse, accents, forme juridique et ponctuation', () => {
    expect(normalizeCompanyName('Grabli Architecture Sasu')).toBe('grabli architecture');
    expect(normalizeCompanyName('Groupement GRABLI Architecture')).toBe('grabli architecture');
    expect(normalizeCompanyName('Egis Bâtiments Nord-Est S.A.S.')).toBe('egis batiments nord est');
  });
});
