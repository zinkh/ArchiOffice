import { describe, expect, it } from 'vitest';
import { composerProposition, decouperPages, extraitsPourPrompt, normaliserOuvrages, rapprocherArticles } from '../doeOuvrages';

describe('normaliserOuvrages', () => {
  it('exige une désignation, borne les textes, lit la quantité et écarte les doublons', () => {
    const res = normaliserOuvrages([
      { designation: ' Chaudière gaz à condensation ', unite: 'u', quantite: '2,5', marque: 'Viessmann', source_page: 4 },
      { designation: 'Chaudière gaz à condensation', marque: 'viessmann' },
      { designation: '   ' }, { designation: 'Plancher', quantite: -3 }, null, 'x',
    ]);
    expect(res).toHaveLength(2);
    expect(res[0]).toMatchObject({ designation: 'Chaudière gaz à condensation', quantite: 2.5, source_page: '4' });
    expect(res[1].quantite).toBeNull();
    expect(normaliserOuvrages('nope')).toEqual([]);
  });
});

describe('rapprocherArticles', () => {
  const articles = [
    { id: 'a1', designation: 'Chaudière gaz à condensation 24 kW' },
    { id: 'a2', designation: 'Menuiserie aluminium double vitrage' },
    { id: 'a3', designation: null },
  ];
  it('propose les articles dont les mots utiles recouvrent la désignation', () => {
    const res = rapprocherArticles('Fourniture chaudière gaz condensation', articles);
    expect(res.map(r => r.id)).toEqual(['a1']);
  });
  it('ne propose rien sans ressemblance suffisante', () => {
    expect(rapprocherArticles('Peinture acrylique', articles)).toEqual([]);
    expect(rapprocherArticles('', articles)).toEqual([]);
  });
});

describe('pages et extraits', () => {
  it('découpe un texte lu par OCR selon les repères de page', () => {
    expect(decouperPages('--- page 1 ---\nA\n\n--- page 2 ---\nB')).toEqual(['A', 'B']);
    expect(decouperPages('texte seul')).toEqual(['texte seul']);
  });
  it('répartit le budget entre les pages en gardant les repères', () => {
    const e = extraitsPourPrompt(['a'.repeat(1000), 'b'.repeat(1000)], 600);
    expect(e).toContain('--- page 1 ---');
    expect(e).toContain('--- page 2 ---');
    expect(e.length).toBeLessThanOrEqual(600);
  });
});

describe('composerProposition', () => {
  it('rend des lignes à analyser, sans avis ni commentaire repris du modèle', () => {
    const res = composerProposition({ composition: [{ type: 'plan', designation: 'Plan chaufferie', pages: '4', avis: 'approved', commentaire: 'x' }, { designation: '' }] }, () => 'id1');
    expect(res).toEqual([{ id: 'id1', type: 'plan', designation: 'Plan chaufferie', reference: '', pages: '4', avis: 'pending', commentaire: null }]);
    expect(composerProposition('nope')).toEqual([]);
  });
});
