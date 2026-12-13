import { describe, expect, it } from 'vitest';
import { parseMailRecipients } from '../mailRecipients';

describe('parseMailRecipients', () => {
  it('lit les adresses seules et la forme « Nom <adresse> »', () => {
    expect(parseMailRecipients('a@x.fr, "Jean Dupont" <jd@x.fr>; Sarl Bat <bat@x.fr>')).toEqual([
      { name: 'a@x.fr', email: 'a@x.fr' },
      { name: 'Jean Dupont', email: 'jd@x.fr' },
      { name: 'Sarl Bat', email: 'bat@x.fr' },
    ]);
  });

  it('dédoublonne entre À et Cc sans tenir compte de la casse', () => {
    expect(parseMailRecipients('A@x.fr', 'a@x.fr, b@x.fr')).toEqual([
      { name: 'A@x.fr', email: 'A@x.fr' },
      { name: 'b@x.fr', email: 'b@x.fr' },
    ]);
  });

  it('ignore les fragments vides', () => {
    expect(parseMailRecipients(' , ;', '')).toEqual([]);
  });
});
