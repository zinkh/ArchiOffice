import { describe, expect, it } from 'vitest';
import {
  actualiserDocument, articlesParPoste, etatLigne, ligneDeMesure, mesuresDesPlans, uniteCompatible, type MesurePlan,
} from '../metreLiaison';
import type { Ligne } from '../../types/dpgf';

const mesure = (valeur: number, pageId = 'g'): MesurePlan => ({
  posteId: 'po', pageId, repere: 'M01', poste: 'Parquet', page: 'RDC', valeur, unite: 'm²', couleur: '#2563eb', lotId: null,
});

const article = (surcharge: Partial<Ligne> = {}): Ligne => ({
  id: 'a1', numero: '1.1', designation: 'Parquet', unite: 'm²', quantite: 0, prixUnitaire: 10, prixTotal: 0, type: 'ouvrage', ...surcharge,
} as Ligne);

const doc = (lignes: Ligne[]) => ({
  lots: [{ id: 'l', numero: '1', titre: 'Sols', sousTotal: 0, chapitres: [{ id: 'c', numero: '1.1', titre: 'x', lignes }] }],
});

describe('mesuresDesPlans', () => {
  it('rend une mesure par poste et par page', () => {
    const m = mesuresDesPlans({
      pages: [{ id: 'g', nom: 'RDC' }, { id: 'h', nom: 'Étage' }],
      postes: [{ id: 'po', repere: 'M01', nom: 'Parquet', unite: 'm²', couleur: '#000000', lot_id: 'L', parPage: { g: 12.5, h: 3 } }],
    } as any);
    expect(m.map(x => [x.pageId, x.page, x.valeur, x.lotId])).toEqual([['g', 'RDC', 12.5, 'L'], ['h', 'Étage', 3, 'L']]);
  });
});

describe('ligneDeMesure et etatLigne', () => {
  const ligne = ligneDeMesure(mesure(22.89));

  it('garde le lien avec le plan et un libellé lisible', () => {
    expect(ligne.libelle).toBe('M01 Parquet, RDC');
    expect(ligne.expression).toBe('22,89');
    expect(ligne.mesure).toEqual({ posteId: 'po', pageId: 'g', valeur: 22.89 });
  });

  it('distingue à jour, périmée, modifiée à la main et disparue', () => {
    expect(etatLigne(ligne, [mesure(22.89)])).toBe('a_jour');
    expect(etatLigne(ligne, [mesure(24)])).toBe('perimee');
    expect(etatLigne({ ...ligne, expression: '30' }, [mesure(24)])).toBe('modifiee');
    expect(etatLigne(ligne, [mesure(5, 'autre')])).toBe('disparue');
    expect(etatLigne({ id: 'x', quantite: 1 }, [])).toBe(null);
  });
});

describe('actualiserDocument', () => {
  const liee = (v: number) => ligneDeMesure(mesure(v));

  it('met à jour quantité, montant et sous-total des articles périmés, sans toucher au reste', () => {
    const intact = article({ id: 'a2', quantite: 7 });
    const avant = doc([article({ quantite: 18, quantiteDetails: [liee(20), { id: 'm', expression: '-2', quantite: -2 }] }), intact]);
    const { lots, articles } = actualiserDocument(avant.lots as any, [mesure(24)]);
    const [a, b] = lots[0].chapitres[0].lignes as Ligne[];
    expect(articles).toBe(1);
    expect(a.quantite).toBe(22);
    expect(a.prixTotal).toBe(220);
    expect(a.quantiteDetails![0].mesure!.valeur).toBe(24);
    expect(lots[0].sousTotal).toBe(220);
    expect(b).toBe(intact);
    expect((avant.lots[0].chapitres[0].lignes[0] as Ligne).quantite).toBe(18);
  });

  it('n’écrase ni une ligne retouchée à la main ni une mesure disparue', () => {
    const avant = doc([article({ quantiteDetails: [{ ...liee(20), expression: '30' }] }), article({ id: 'a2', quantiteDetails: [liee(5)] })]);
    const { lots, articles } = actualiserDocument(avant.lots as any, []);
    expect(articles).toBe(0);
    expect(lots).toBe(avant.lots);
  });

  it('descend dans les sous-articles', () => {
    const parent = article({ id: 'p', children: [article({ id: 'e', quantiteDetails: [liee(1)] })] });
    const { lots, articles } = actualiserDocument(doc([parent]).lots as any, [mesure(3)]);
    expect(articles).toBe(1);
    expect((lots[0].chapitres[0].lignes[0] as Ligne).children![0].quantite).toBe(3);
  });

  it('refuse un article dont le total deviendrait négatif', () => {
    const avant = doc([article({ quantiteDetails: [liee(20), { id: 'm', expression: '-10', quantite: -10 }] })]);
    const r = actualiserDocument(avant.lots as any, [mesure(2)]);
    expect([r.articles, r.refuses]).toEqual([0, 1]);
  });
});

describe('articlesParPoste', () => {
  it('liste les articles qui utilisent chaque poste', () => {
    const d = doc([article({ quantiteDetails: [ligneDeMesure(mesure(1)), ligneDeMesure(mesure(2, 'h'))] })]);
    expect(articlesParPoste(d.lots as any)).toEqual({ po: ['1.1'] });
  });
});

describe('uniteCompatible', () => {
  it('rapproche les écritures usuelles et accepte une unité absente', () => {
    expect(uniteCompatible('M2', 'm²')).toBe(true);
    expect(uniteCompatible('m', 'ml')).toBe(true);
    expect(uniteCompatible('U', 'u')).toBe(true);
    expect(uniteCompatible('', 'u')).toBe(true);
    expect(uniteCompatible('ml', 'm²')).toBe(false);
  });
});
