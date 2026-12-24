// Le montant attribué dans l'ACT, le DPGF du marché et la situation à 100 % doivent être égaux.
import { describe, expect, it } from 'vitest';
import type { DPGF, Lot, OffreDocument } from '../../types/dpgf';
import { ajoutsEntreprise, prixEntreprise } from '../comparatifPrix';
import { quantitesAcceptees, quantitesEntreprise, totalLotQuantites } from '../quantitesEntreprise';
import { netApresRemise, type RemiseCommerciale } from '../remiseCommerciale';
import { dpgfDuMarche, snapshotOffre } from '../marcheAct';
import { figer, lignesASaisir, lignesDuMarche, montantDepuisLignes, validerAvancementLignes } from '../situationDetaillee';
import { LIGNE_REMISE, remiseDuMarche } from '../lignesMarche';

const ligne = (id: string, quantite: number, extra: object = {}) =>
  ({ id, numero: id, designation: id, unite: 'u', quantite, prixUnitaire: 50, prixTotal: quantite * 50, type: 'ouvrage', ...extra });
const doc = (lignes: object[]) => ({
  id: 'd', TVA: 20, totalHT: 0, totalTTC: 0,
  lots: [{ id: 'dl', numero: '02', titre: 'Gros oeuvre', sousTotal: 0, chapitres: [{ id: 'c', numero: '1', titre: 'C', lignes }] }],
}) as unknown as DPGF;
const offre = (extra: Partial<OffreDocument>): OffreDocument => ({
  id: 'o', entrepriseId: 'E', entrepriseNom: 'Dupont', dateReception: '', fichierNom: '', importedAt: '1', documentVersion: '1',
  prix: {}, anomalies: [], statut: 'validee', ...extra,
});

function troisMontants(dpgf: DPGF, o: OffreDocument, remise?: RemiseCommerciale) {
  const lot = dpgf.lots[0] as Lot;
  const brut = totalLotQuantites(lot, prixEntreprise([o], 'E'), ajoutsEntreprise([o], 'E', lot.id), 'moe', quantitesEntreprise([o], 'E'), quantitesAcceptees([o], 'E'))!;
  const attribue = netApresRemise(brut, remise);
  const offre_snapshot = snapshotOffre(o, lot, { id: 'E', nom: 'Dupont' }, attribue, new Date(), { offres: [o] });
  const reference = lignesDuMarche(dpgf, [o], { entreprise_nom: 'Dupont', lot_numero: '02', offre_snapshot });
  const cent = figer(lignesASaisir(reference.lignes, null, null)).map(l => ({ ...l, avancementPct: 100 }));
  return { attribue, dpgf: dpgfDuMarche(dpgf, '02', offre_snapshot), situation: montantDepuisLignes(cent), reference };
}

describe('attribution, DPGF du marché et situation à 100 % : même total', () => {
  const cas: [string, object[], Partial<OffreDocument>, RemiseCommerciale | undefined, number][] = [
    ['offre simple', [ligne('a', 2), ligne('b', 4)], { prix: { a: 10, b: 10 } }, undefined, 60],
    ['article « pour mémoire » chiffré', [ligne('a', 6), ligne('b', 1, { pourMemoire: true })], { prix: { a: 10, b: 100 } }, undefined, 160],
    ['quantité acceptée', [ligne('a', 6)], { prix: { a: 10 }, quantites: { a: 7.2 }, quantitesAcceptees: ['a'] }, undefined, 72],
    ['quantité proposée non acceptée', [ligne('a', 6)], { prix: { a: 10 }, quantites: { a: 7.2 } }, undefined, 60],
    ['remise de 10 %', [ligne('a', 6)], { prix: { a: 10 } }, { mode: 'pourcentage', valeur: 10 }, 54],
    ['option chiffrée', [ligne('a', 6), ligne('b', 1, { nature: 'option' })], { prix: { a: 10, b: 40 } }, undefined, 60],
    ['article non chiffré', [ligne('a', 6), ligne('b', 1)], { prix: { a: 10, b: null } }, undefined, 60],
    ['poste ajouté', [ligne('a', 6)], { prix: { a: 10 }, postesAjoutes: [{ id: 'p', numero: 'X', designation: 'X', unite: 'ens', quantite: null, prixUnitaire: 25, lotId: 'dl' }] }, undefined, 85],
  ];
  it.each(cas)('%s', (_nom, lignes, o, remise, attendu) => {
    const r = troisMontants(doc(lignes), offre(o), remise);
    expect([r.attribue, r.dpgf.dpgf.totalHT, r.situation]).toEqual([attendu, attendu, attendu]);
    expect(r.dpgf.ecart).toBe(0);
  });
});

describe('remise du marché', () => {
  it('se déduit à la part des travaux exécutés, sans saisie', () => {
    const { reference } = troisMontants(doc([ligne('a', 5), ligne('b', 5)]), offre({ prix: { a: 10, b: 10 } }), { mode: 'montant', valeur: 20 });
    const lignes = reference.lignes.map(l => ({ ...l, avancementPct: l.ligneId === 'a' ? 100 : 0 }));
    expect(lignes.at(-1)).toMatchObject({ ligneId: LIGNE_REMISE, montantHt: -20 });
    expect(montantDepuisLignes(lignes)).toBe(40);
    expect(montantDepuisLignes(validerAvancementLignes(lignes).lignes)).toBe(40);
  });
  it('n\'invente rien : montant plus haut, absent, ou simple arrondi', () => {
    expect(remiseDuMarche(100, 120, 3)).toBe(0);
    expect(remiseDuMarche(100, 0, 3)).toBe(0);
    expect(remiseDuMarche(100.01, 100, 3)).toBe(0);
  });
  it('signale un marché que le détail n\'explique pas', () => {
    const d = doc([ligne('a', 6)]);
    const snap = snapshotOffre(offre({ prix: { a: 10 } }), d.lots[0], { id: 'E', nom: 'Dupont' }, 100)!;
    expect(dpgfDuMarche(d, '02', snap).ecart).toBe(40);
  });
});
