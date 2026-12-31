import { describe, expect, it } from 'vitest';
import { citations, consigneDtu, controlerNormes } from '../normesCctp';
import { trouvaillePourId } from '../proRecherche';

const officiels = [
  { code: 'NF DTU 20.1', numero: '20.1', titre: 'Maçonnerie' }, { code: 'FD DTU 39', numero: '39', titre: 'Mémento' }, { code: 'NF DTU 39', numero: '39', titre: 'Vitrerie' },
  { code: 'NF DTU 26.1', numero: '26.1', titre: 'Enduits' }, { code: 'NF DTU 60.11', numero: '60.11', titre: 'Calcul' }, { code: 'NF DTU 21', numero: '21', titre: 'Béton' },
];
const doc = (texte: string): any => ({ lots: [{ id: 'l', numero: '01', titre: 'Gros œuvre', cctpDescription: 'Selon NF DTU 21.', chapitres: [{ id: 'c', numero: '1', titre: 'Murs', cctpDescription: 'DTU 77.7',
  lignes: [{ id: 'p', numero: '1.1', designation: 'Parent', type: 'ouvrage', children: [{ id: 'a', numero: '1.1.1', designation: 'Mur', type: 'ouvrage', cctpDescription: texte }] }] }] }] });

describe('citations', () => {
  it.each([
    ['selon le NF DTU 20.1.', ['20.1']], ['DTU n° 20.1 P1-1 et DTU 21', ['20.1', '21']], ['NF DTU 20.1, 26.1 et 60.11', ['20.1', '26.1', '60.11']],
    ['NF DTU 20.1, 12.5 mm d’épaisseur', ['20.1']], ['[b]NF DTU[/b] 39', ['39']], ['NF\u00a0DTU\u00a060.1', ['60.1']], ['DTU série 43', []], ['le DTU applicable', []], ['DTU 20.1.4', ['20.1.4']],
  ])('%s', (texte, attendu) => { expect(citations(texte).dtu).toEqual(attendu); });
  it('relève les autres textes sans confondre avec un DTU', () => {
    expect(citations('NF EN 206/CN, NF EN ISO 10140-2, NF C 15-100, EN 13501-1, Eurocode 5 et arrêté du 25 juin 1980. NF DTU 20.1').autres)
      .toEqual(['NF EN 206', 'NF EN ISO 10140-2', 'NF C 15-100', 'EN 13501-1', 'Eurocode 5', 'arrêté du 25 juin 1980']);
    expect(citations(undefined)).toEqual({ dtu: [], autres: [] });
  });
});

describe('controlerNormes', () => {
  it('signale un DTU inconnu dans un sous-article, un chapitre ou un lot, et donne l’objet des autres', () => {
    const r = controlerNormes(doc('NF DTU 60.1 puis NF DTU 39 et NF EN 771-1'), officiels);
    expect(r.issues.map(i => [i.articleId, i.detail, i.severity])).toEqual([['c', '77.7', 'warning'], ['a', '60.1', 'warning']]);
    expect(r.dtu).toEqual([{ libelle: 'NF DTU 21', titre: 'Béton', postes: ['l'] }, { libelle: 'NF DTU 39', titre: 'Vitrerie', postes: ['a'] }]);
    expect(r.autres).toEqual([{ libelle: 'NF EN 771-1', titre: '', postes: ['a'] }]);
  });
  it('ne juge rien sans la liste officielle', () => { const r = controlerNormes(doc('DTU 99.9'), []); expect(r.issues).toEqual([]); expect(r.dtu.map(d => d.libelle)).toContain('DTU 99.9'); });
  it('mène au lot et au chapitre signalés', () => { expect(trouvaillePourId(doc(''), 'l')).toMatchObject({ kind: 'lot' }); expect(trouvaillePourId(doc(''), 'c')).toMatchObject({ kind: 'chapitre', chapIdx: 0 }); });
  it('donne la liste au rédacteur', () => { expect(consigneDtu(officiels)).toContain('- NF DTU 20.1 : Maçonnerie'); expect(consigneDtu([])).toBe(''); });
});
