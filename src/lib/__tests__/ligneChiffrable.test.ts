import { describe, expect, it } from 'vitest';
import { estArticleChiffrable, typeApresChiffrage } from '../ligneChiffrable';
import { prixPatch, quantitePatch } from '../quantites';
import { sumLigne, recomputeLot } from '../../components/pro/treeOps';
import { chapitresDuLot } from '../comparatifPrix';
import { versComparatif } from '../bpuToAct';
import type { Ligne, Lot, OffreDocument } from '../../types/dpgf';

const ligne = (p: Partial<Ligne>): Ligne => ({ id: 'x', numero: '1', designation: 'L', unite: 'u', quantite: 0, prixUnitaire: 0, prixTotal: 0, type: 'ouvrage', ...p }) as Ligne;

describe('ligne chiffrable : une seule règle', () => {
  const titreChiffre = ligne({ id: 't', numero: '3.1', type: 'titre', quantite: 3, prixUnitaire: 800, prixTotal: 2400, children: [] });
  const article = ligne({ id: 'a', numero: '3.2', quantite: 2, prixUnitaire: 100, prixTotal: 200 });
  const pse = ligne({ id: 'p', numero: '3.3', quantite: 1, prixUnitaire: 50, prixTotal: 50, nature: 'pse' });
  const lot = { id: 'dl', numero: '03', titre: 'Charpente', projectLotId: 'pl', sousTotal: 0, chapitres: [{ id: 'c', numero: '3', titre: 'Ch', lignes: [titreChiffre, article, pse] }] } as unknown as Lot;

  it('un titre sans sous-article ne se chiffre pas, un article oui', () => {
    expect(estArticleChiffrable(titreChiffre)).toBe(false);
    expect(estArticleChiffrable(article)).toBe(true);
    expect(estArticleChiffrable({ ...article, cctpOnly: true })).toBe(false);
  });

  it('les totaux du DPGF et le comparatif retiennent les mêmes lignes', () => {
    expect(sumLigne(titreChiffre)).toBe(0);
    expect(recomputeLot(lot).sousTotal).toBe(200);
    expect(chapitresDuLot(lot)[0].lignes.map(l => l.id)).toEqual(['a', 'p']);
  });

  it('le comparatif enregistré ignore le titre et ne compte pas la PSE dans le sous-total', () => {
    const offres = [{ id: 'o', entrepriseId: 'e', entrepriseNom: 'E', prix: { t: 900, a: 110, p: 60 }, statut: 'validee' }] as unknown as OffreDocument[];
    const { comparatif } = versComparatif([lot], offres);
    const articles = comparatif[0].articles;
    expect(articles.some(a => a.id === 't')).toBe(false);
    expect(articles.find(a => a.id === 'p')?.hors_base).toBe(true);
    expect(articles.find(a => a.is_subtotal)?.prix.e).toBe(220);
  });

  it("saisir une quantité ou un prix sur un titre sans sous-article en fait un article", () => {
    const titre = ligne({ type: 'titre', children: [] });
    expect(quantitePatch(titre, '3')?.type).toBe('ouvrage');
    expect(prixPatch(titre, '800')?.type).toBe('ouvrage');
    expect(prixPatch(titre, '0')?.type).toBeUndefined();
    expect(typeApresChiffrage({ type: 'titre', children: [{}] }, 5)).toEqual({});
    expect(prixPatch(article, '120')?.type).toBeUndefined();
  });
});
