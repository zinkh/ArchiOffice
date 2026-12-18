import { describe, expect, it } from 'vitest';
import { adressesInvalides, copieEnvoi, splitAddresses } from '../mailAdresses';

describe('mailAdresses', () => {
  it('découpe sur virgules et points-virgules', () => {
    expect(splitAddresses(' a@b.fr ; c@d.fr,, ')).toEqual(['a@b.fr', 'c@d.fr']);
  });

  it('signale les adresses invalides, admet la forme « Nom <adresse> »', () => {
    expect(adressesInvalides('Moa <moa@ville.fr>, bet@bet.fr, pas-une-adresse, x@')).toEqual(['pas-une-adresse', 'x@']);
    expect(adressesInvalides('')).toEqual([]);
  });

  it('copie : Cc saisi puis expéditeur, sans doublon ni destinataire principal', () => {
    expect(copieEnvoi('moa@ville.fr, MOA@ville.fr, bet@bet.fr', ['bet@bet.fr'], 'contact@aazs.fr'))
      .toBe('moa@ville.fr, contact@aazs.fr');
  });

  it('copie : expéditeur seul quand rien n\'est saisi, rien s\'il est destinataire', () => {
    expect(copieEnvoi('', ['ent@x.fr'], 'contact@aazs.fr')).toBe('contact@aazs.fr');
    expect(copieEnvoi('', ['Contact@aazs.fr'], 'contact@aazs.fr')).toBeUndefined();
    expect(copieEnvoi('  ', ['ent@x.fr'], null)).toBeUndefined();
  });
});
