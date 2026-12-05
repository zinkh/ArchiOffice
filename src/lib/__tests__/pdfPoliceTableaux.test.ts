// Police et pied de page communs aux exports PDF (pdfTexte.optionsAvecPolice, pdfLetterhead.piedDePageDocument).
import { afterEach, describe, expect, it } from 'vitest';
import { optionsAvecPolice } from '../pdfTexte';
import { piedDePageDocument, setActiveMandataire } from '../pdfLetterhead';

const cabinet = { agencyName: 'AAZS', address: '23 Bd de l’Europe 54500 VANDOEUVRE-LES-NANCY', siret: '102 663 416 00018' };

describe('optionsAvecPolice', () => {
  it('impose la famille de police au tableau, en gardant les styles existants', () => {
    const options = optionsAvecPolice({ styles: { fontSize: 8, cellPadding: 2 }, head: [['A']] }, { famille: 'LiberationSans', liberation: true });
    expect(options.styles).toEqual({ fontSize: 8, cellPadding: 2, font: 'LiberationSans' });
    expect(options.head).toEqual([['A']]);
  });

  it('garde ≤ ≥ ≈ avec Liberation Sans et les remplace avec Helvetica', () => {
    const cellule = () => ({ cell: { text: ['≤ 5 m ≥ 2 ≈ 3'] } });
    const avec = cellule(); optionsAvecPolice({}, { famille: 'LiberationSans', liberation: true }).didParseCell(avec);
    const sans = cellule(); optionsAvecPolice({}, { famille: 'helvetica', liberation: false }).didParseCell(sans);
    expect(avec.cell.text).toEqual(['≤ 5 m ≥ 2 ≈ 3']);
    expect(sans.cell.text).toEqual(['<= 5 m >= 2 ~ 3']);
  });

  it('traite chaque ligne d\'une cellule multiligne', () => {
    const data = { cell: { text: ['→ un', '≠ deux'] } };
    optionsAvecPolice({}, { famille: 'helvetica', liberation: false }).didParseCell(data);
    expect(data.cell.text).toEqual(['-> un', '!= deux']);
  });

  it('appelle ensuite le didParseCell d\'origine, sur le texte déjà nettoyé', () => {
    const vus: string[][] = [];
    const options = optionsAvecPolice({ didParseCell: (d: any) => vus.push([...d.cell.text]) }, { famille: 'helvetica', liberation: false });
    options.didParseCell({ cell: { text: ['≥ 3'] } });
    expect(vus).toEqual([['>= 3']]);
  });

  it('ne casse pas sur une cellule sans texte', () => {
    expect(() => optionsAvecPolice({}, { famille: 'helvetica', liberation: false }).didParseCell({ cell: {} })).not.toThrow();
  });
});

describe('piedDePageDocument', () => {
  afterEach(() => setActiveMandataire(null));

  it('sans page de garde, le pied du cabinet est sur toutes les pages', () => {
    const pied = piedDePageDocument(cabinet);
    expect(pied(1)).toContain('AAZS');
    expect(pied(2)).toContain('SIRET 102 663 416 00018');
  });

  it('avec une page de garde, celle-ci n\'a aucun pied', () => {
    const pied = piedDePageDocument(cabinet, { pageDeGarde: true });
    expect(pied(1)).toBe('');
    expect(pied(2)).toContain('AAZS');
  });

  it('imprime l\'identité du mandataire du groupement, jamais la TVA ni l\'ordre du cabinet', () => {
    setActiveMandataire({ titre: 'BET MANDATAIRE', adresse: '1 rue X 75001 PARIS', telephone: '0102030405', email: 'm@x.fr', siret: '111 222 333 00010', logo: null } as any);
    const ligne = piedDePageDocument({ ...cabinet, vatNumber: 'FR31102663416', oaNumber: 'S26332' }, { pageDeGarde: true })(2);
    expect(ligne).toContain('BET MANDATAIRE');
    expect(ligne).toContain('SIRET 111 222 333 00010');
    expect(ligne).not.toContain('AAZS');
    expect(ligne).not.toContain('FR31102663416');
    expect(ligne).not.toContain('S26332');
  });
});
