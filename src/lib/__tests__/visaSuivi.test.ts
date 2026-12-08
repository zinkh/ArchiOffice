import { describe, expect, it } from 'vitest';
import {
  comparerIndices, dateFr, dateIso, dernieresLignes, entrepriseKey, indicateursParEtat, indiceSuivantVisa,
  normaliserIndice, normaliserNumeroLot, normaliserTexte, recapitulatif, statutFiche, suiteKey, type VisaLigne,
} from '../visaSuivi';

const l = (id: string, extra: Partial<VisaLigne> = {}): VisaLigne => ({
  id, visa_id: 'f1', type: 'plan', designation: 'Plan', etat: 'en_attente', suite_key: 'k1', indice: 'A', ...extra,
});

describe('visaSuivi : indices', () => {
  it('normalise et ordonne les indices', () => {
    expect(normaliserIndice('ind A')).toBe('A');
    expect(normaliserIndice(' Indice b ')).toBe('B');
    expect(normaliserIndice('')).toBeNull();
    expect(comparerIndices('B', 'A')).toBeGreaterThan(0);
    expect(comparerIndices('AA', 'Z')).toBeGreaterThan(0);
    expect(comparerIndices('2', '10')).toBeLessThan(0);
    expect(comparerIndices('0', 'A')).toBeLessThan(0);
    expect(comparerIndices(null, '0')).toBeLessThan(0);
  });

  it('propose l’indice suivant', () => {
    expect(indiceSuivantVisa(null)).toBe('A');
    expect(indiceSuivantVisa('A')).toBe('B');
    expect(indiceSuivantVisa('Z')).toBe('AA');
    expect(indiceSuivantVisa('0')).toBe('1');
  });
});

describe('visaSuivi : suites, statut, dernier indice', () => {
  it('reconnaît la même suite malgré la casse et les accents', () => {
    const a = suiteKey({ lotId: 'L', entrepriseKey: 'c:1', type: 'plan', designation: 'Plan de Façade', emetteur: 'Société Martin' });
    const b = suiteKey({ lotId: 'L', entrepriseKey: 'c:1', type: 'plan', designation: 'plan de facade', emetteur: 'societe martin' });
    expect(a).toBe(b);
    expect(entrepriseKey('abc', 'x')).toBe('c:abc');
    expect(entrepriseKey(null, ' Zinguerie  DURAND ')).toBe('n:zinguerie durand');
    expect(entrepriseKey(null, '')).toBe('');
    expect(normaliserTexte('Œuvre')).toBe('oeuvre');
  });

  it('déduit le statut des états', () => {
    expect(statutFiche(['V', 'en_attente'], 'approved')).toBe('pending');
    expect(statutFiche(['V', 'VO', 'R'], 'pending')).toBe('rejected');
    expect(statutFiche(['V', 'VO'], 'pending')).toBe('commented');
    expect(statutFiche(['V', 'SO'], 'pending')).toBe('approved');
    expect(statutFiche([], 'approved')).toBe('approved');
    expect(statutFiche([], 'autre')).toBe('pending');
  });

  it('garde le dernier indice de chaque suite', () => {
    const lignes = [l('1', { indice: 'A' }), l('2', { indice: 'B' }), l('3', { suite_key: 'k2', indice: 'A' })];
    expect(dernieresLignes(lignes).map(x => x.id).sort()).toEqual(['2', '3']);
  });

  it('départage deux lignes de même indice par la date de réception', () => {
    const lignes = [l('1', { date_reception: '2025-01-01' }), l('2', { date_reception: '2025-02-01' })];
    expect(dernieresLignes(lignes).map(x => x.id)).toEqual(['2']);
  });

  it('compte les cinq états, zéros compris', () => {
    expect(indicateursParEtat([l('1', { etat: 'V' }), l('2', { etat: 'R' }), l('3', { etat: 'V' })]))
      .toEqual({ en_attente: 0, V: 2, VO: 0, R: 1, SO: 0, total: 3 });
  });

  it('applique les filtres après le choix du dernier indice', () => {
    const lignes = [l('1', { indice: 'A', etat: 'R' }), l('2', { indice: 'B', etat: 'V' })];
    expect(recapitulatif(lignes, { etat: 'R' }).lignes).toHaveLength(0);
    expect(recapitulatif(lignes, { etat: 'R', historique: true }).lignes).toHaveLength(1);
    expect(recapitulatif(lignes).lignes.map(x => x.id)).toEqual(['2']);
  });
});

describe('visaSuivi : dates et lots', () => {
  it('valide et formate les dates', () => {
    expect(dateIso('2025-10-07')).toBe('2025-10-07');
    expect(dateIso('2025-10-07T12:00:00Z')).toBe('2025-10-07');
    expect(dateIso('2025-02-30')).toBeNull();
    expect(dateIso('07/10/2025')).toBeNull();
    expect(dateFr('2025-10-07')).toBe('07/10/2025');
    expect(dateFr('n/a')).toBe('');
  });

  it('rapproche les numéros de lot', () => {
    expect(normaliserNumeroLot('05.1')).toBe(normaliserNumeroLot('5.1'));
    expect(normaliserNumeroLot(' 10A ')).toBe('10a');
    expect(normaliserNumeroLot('05')).toBe('5');
  });
});
