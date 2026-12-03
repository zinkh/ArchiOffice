import { describe, expect, it } from 'vitest';
import { dateCellule, lireClasseur, lireEnteteLot, lireFeuille, type Cellule } from '../visaImportParser';

// Grille minimale d'une feuille « une feuille par lot » : en-tête, tableau, sections, pied de page.
const grille = (tableau: Cellule[][], entetes: Cellule[][] = []) => ({
  nom: '05',
  lignes: [
    ['Lot 05', 'Couverture'], ['Date d’émission', 45937], ["L'entreprise", 'Toitures Martin'], ...entetes,
    ['Identifiant', null, 'Emetteur', 'Date récep.', 'Ind.', 'Ex.', 'Etat'],
    ...tableau,
  ],
});

describe('visaImportParser', () => {
  it('lit les dates en série Excel, ISO et JJ/MM/AAAA, et refuse le reste', () => {
    expect(dateCellule(45937)).toBe('2025-10-07');
    expect(dateCellule('2025-10-07')).toBe('2025-10-07');
    expect(dateCellule('07/10/2025')).toBe('2025-10-07');
    expect(dateCellule(12)).toBeNull();
    expect(dateCellule('bientôt')).toBeNull();
  });

  it('lit l’en-tête de lot, y compris un lot double', () => {
    expect(lireEnteteLot('Lot 05', 'Couverture')).toEqual({ numeros: ['05'], titre: 'Couverture' });
    expect(lireEnteteLot('Lot 01 - 02', 'Terrassement')?.numeros).toEqual(['01', '02']);
    expect(lireEnteteLot('Autre', 'x')).toBeNull();
  });

  it('retrouve les colonnes par leur libellé, même décalées, et lit les lignes', () => {
    const f = lireFeuille({
      nom: 'S',
      lignes: [
        ['Lot 05', 'Couverture'], ["L'entreprise", 'Martin'],
        ['Identifiant', null, null, 'Emetteur', 'Date récep.', 'Ind.', 'Ex.', 'Etat'],
        ['Plan de toiture', null, null, 'Martin', 45937, 'a', 2, 'VO'],
      ],
    });
    expect(f.entreprise).toBe('Martin');
    expect(f.lignes).toHaveLength(1);
    expect(f.lignes[0]).toMatchObject({ designation: 'Plan de toiture', emetteur: 'Martin', indice: 'A', date_reception: '2025-10-07', nb_exemplaires: 2, etat: 'VO' });
  });

  it('sépare dossiers techniques et plans, ignore intertitres, légende et pied de page', () => {
    const f = lireFeuille(grille([
      ['Dossier Technique'],
      ['Fiche produit zinc', null, 'Martin', 45937, 'A', 1, 'V'],
      ['Sous-titre sans données'],
      ['Plans'],
      ['Plan de toiture', null, 'Martin', 45938, 'B', 1, 'R'],
      ['Visé sans observation (V)'],
      ['Documents à fournir'],
      ['Note de calcul charpente'],
      ['Le visa des documents ne dégage pas l’entreprise'],
      ['Document hors tableau', null, 'X', 45939, 'A', 1, 'V'],
    ]));
    expect(f.lignes.map(l => [l.type, l.designation, l.etat])).toEqual([
      ['dossier_technique', 'Fiche produit zinc', 'V'],
      ['plan', 'Plan de toiture', 'R'],
    ]);
    expect(f.intertitres_ignores).toBe(1);
    expect(f.a_fournir.map(a => a.designation)).toEqual(['Note de calcul charpente']);
  });

  it('signale sans le deviner une ligne sans date, une date dans Ex. ou dans Etat, un état inconnu', () => {
    const f = lireFeuille(grille([
      ['Sans date', null, 'M', null, 'A', 1, 'V'],
      ['Date dans Ex', null, 'M', 45937, 'A', 45940, 'V'],
      ['Date dans Etat', null, 'M', 45937, 'A', 1, 45941],
      ['Etat bizarre', null, 'M', 45937, 'A', 1, 'peut-être'],
    ]));
    const d = f.lignes.map(l => l.drapeaux);
    expect(d[0]).toContain('sans_date');
    expect(d[1]).toContain('ex_date');
    expect(d[2]).toContain('etat_date');
    expect(f.lignes[2].etat).toBe('en_attente');
    expect(d[3]).toContain('etat_inconnu');
  });

  it('marque ignorée une feuille sans tableau, sans faire échouer le classeur', () => {
    const r = lireClasseur([{ nom: 'Liste Plans', lignes: [['Rien ici']] }, grille([['Plan', null, 'M', 45937, 'A', 1, 'V']])]);
    expect(r[0].ignoree).toBeTruthy();
    expect(r[1].lignes).toHaveLength(1);
  });
});
