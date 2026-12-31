import { describe, expect, it } from 'vitest';
import { fusionnerGeneration, lotsDepuisGeneration, lotsExistants } from '../cctpGeneration';

describe('lotsDepuisGeneration', () => {
  it('numérote à la suite des lots existants et marque la provenance IA', () => {
    let n = 0;
    const lots = lotsDepuisGeneration(
      [{ titre: 'Menuiseries extérieures', description: 'NF DTU 36.5', chapitres: [
        { titre: 'Fenêtres', description: '', articles: [{ designation: 'Fenêtre bois 2 vantaux', unite: 'U', localisation: 'Séjour', description: 'Uw ≤ 1,3' }] },
      ] }],
      3,
      'nomic',
      () => `id${n++}`,
    );
    expect(lots[0].numero).toBe('04');
    expect(lots[0].chapitres[0].numero).toBe('04.1');
    const ligne = lots[0].chapitres[0].lignes[0];
    expect(ligne).toMatchObject({ numero: '04.1.1', designation: 'Fenêtre bois 2 vantaux', localisation: 'Séjour', cctpDescription: 'Uw ≤ 1,3', genereParIa: 'nomic', quantite: 0, prixUnitaire: 0 });
    expect((lots[0] as any).cctpDescription).toBe('NF DTU 36.5');
  });
});

describe('fusionnerGeneration', () => {
  let n = 0; const uid = () => `n${n++}`;
  const ligne = (p: object) => ({ id: 'a', numero: '3.1', type: 'ouvrage', designation: 'Bardage double peau', unite: 'm²', quantite: 160, prixUnitaire: 115, prixTotal: 18400, cctpDescription: '', children: [], ...p }) as any;
  const document = (lignes: any[]) => [{ id: 'l', numero: '03', titre: 'Façades', sousTotal: 18400, chapitres: [
    { id: 'c1', numero: '1', titre: 'PRESCRIPTIONS GENERALES', cctpOnly: true, cctpDescription: '', lignes: [] }, { id: 'c3', numero: '3', titre: 'DESCRIPTION DES OUVRAGES', lignes }] }] as any[];
  const genere = (articles: string[], titre = 'Lot 03 façades') => [{ titre, description: 'Généralités', chapitres: [{ titre: 'Description des ouvrages', description: '', articles: articles.map(designation => ({ designation, unite: 'ml', localisation: 'Nord', description: `Texte ${designation}` })) }] }];

  it('écrit le texte dans l’article repris de l’avant-métré, sans toucher quantité ni prix ni créer de doublon', () => {
    const { lots, touches } = fusionnerGeneration(document([ligne({})]), genere(['Bardage double peau', 'Bavette']), 'llm', uid);
    expect(lots).toHaveLength(1); expect(touches).toEqual(['l']);
    expect(lots[0].chapitres[1].lignes).toMatchObject([
      { id: 'a', unite: 'm²', quantite: 160, prixTotal: 18400, cctpDescription: 'Texte Bardage double peau', genereParIa: 'llm', localisation: 'Nord' },
      { numero: '3.2', designation: 'Bavette', quantite: 0 }]);
  });
  it('ne remplace jamais un texte écrit ni un article en cours d’édition', () => {
    const avant = document([ligne({ cctpDescription: 'Mon texte' }), ligne({ id: 'b', designation: 'Bavette', marqueur: { statut: 'en_cours' } })]);
    const { lots } = fusionnerGeneration(avant, genere(['Bardage double peau', 'Bavette']), 'llm', uid);
    expect(lots[0].chapitres[1].lignes).toEqual(avant[0].chapitres[1].lignes);
  });
  it('ajoute un lot absent à la fin et laisse l’original intact', () => {
    const avant = document([ligne({})]);
    const { lots } = fusionnerGeneration(avant, genere(['Peinture'], 'Peinture'), 'llm', uid);
    expect(lots.map(l => l.titre)).toEqual(['Façades', 'Peinture']); expect(avant).toHaveLength(1); expect(avant[0].chapitres[1].lignes[0].cctpDescription).toBe('');
  });
  it('annonce au modèle les seuls articles sans texte', () => {
    expect(lotsExistants(document([ligne({}), ligne({ id: 'b', designation: 'Bavette', cctpDescription: 'x' })]))).toEqual([{ titre: 'Façades', articles: ['Bardage double peau'] }]);
  });
});
