// Thème des documents : défaut = charte sobre d'origine, normalisation sûre, application aux tableaux PDF et au pied de page.
import { afterEach, describe, expect, it } from 'vitest';
import {
  THEME_PAR_DEFAUT, getActiveDocumentTheme, hexVersArgb, hexVersRgb, normaliserTheme,
  policeExcel, policePdf, policeWord, setActiveDocumentTheme, themeDe,
} from '../documentTheme';
import { TABLEAU_GRIS, agencyFooterLine, tableauGris } from '../pdfLetterhead';

afterEach(() => setActiveDocumentTheme(null));

describe('normaliserTheme', () => {
  it('rend la charte sobre pour une valeur absente ou invalide', () => {
    expect(normaliserTheme(undefined)).toEqual(THEME_PAR_DEFAUT);
    expect(normaliserTheme(null)).toEqual(THEME_PAR_DEFAUT);
    expect(normaliserTheme('police')).toEqual(THEME_PAR_DEFAUT);
    expect(normaliserTheme({ police: 'comic', styleTableau: 'fluo', couleurAccent: 'rouge' })).toEqual(THEME_PAR_DEFAUT);
  });

  it('accepte une couleur #RRGGBB et la met en majuscules, refuse le reste', () => {
    expect(normaliserTheme({ couleurAccent: '#1f3a5f' }).couleurAccent).toBe('#1F3A5F');
    expect(normaliserTheme({ couleurAccent: '#12345' }).couleurAccent).toBeNull();
    expect(normaliserTheme({ couleurAccent: 'url(javascript:1)' }).couleurAccent).toBeNull();
  });

  it('borne la hauteur du logo', () => {
    expect(normaliserTheme({ logoHauteurMm: 2 }).logoHauteurMm).toBe(8);
    expect(normaliserTheme({ logoHauteurMm: 500 }).logoHauteurMm).toBe(30);
    expect(normaliserTheme({ logoHauteurMm: 'abc' }).logoHauteurMm).toBe(14);
  });

  it('nettoie le pied de page : une seule ligne, longueur bornée', () => {
    expect(normaliserTheme({ piedDePageTexte: '  Ligne 1\nLigne 2\t ' }).piedDePageTexte).toBe('Ligne 1 Ligne 2');
    expect(normaliserTheme({ piedDePageTexte: 'x'.repeat(1000) }).piedDePageTexte).toHaveLength(300);
  });
});

describe('traductions par format', () => {
  it('le thème par défaut garde Helvetica, Arial et Calibri', () => {
    expect(policePdf(THEME_PAR_DEFAUT)).toBe('helvetica');
    expect(policeWord(THEME_PAR_DEFAUT)).toBe('Arial');
    expect(policeExcel(THEME_PAR_DEFAUT)).toBe('Calibri');
  });

  it('convertit une couleur hexadécimale en RVB et en ARGB', () => {
    expect(hexVersRgb('#1F3A5F')).toEqual([31, 58, 95]);
    expect(hexVersArgb('#1f3a5f')).toBe('FF1F3A5F');
  });
});

describe('tableauGris', () => {
  it('sans thème choisi, redonne exactement la charte grise d\'origine', () => {
    const t = tableauGris();
    expect(t.headStyles).toEqual({ fillColor: TABLEAU_GRIS.entete, textColor: 255, fontStyle: 'bold' });
    expect(t.alternateRowStyles).toEqual({ fillColor: TABLEAU_GRIS.alterne });
    expect(t.footStyles).toEqual({ fillColor: TABLEAU_GRIS.entete, textColor: 255, fontStyle: 'bold' });
    expect(t.styles.font).toBe('helvetica');
  });

  it('style « accent » : entête de la couleur du cabinet', () => {
    setActiveDocumentTheme({ styleTableau: 'accent', couleurAccent: '#1F3A5F' });
    expect(tableauGris().headStyles.fillColor).toEqual([31, 58, 95]);
  });

  it('style « accent » sans couleur : retombe sur le gris', () => {
    setActiveDocumentTheme({ styleTableau: 'accent' });
    expect(tableauGris().headStyles.fillColor).toEqual(TABLEAU_GRIS.entete);
  });

  it('style « filets » : entête blanc, pas de lignes alternées', () => {
    setActiveDocumentTheme({ styleTableau: 'filets' });
    const t = tableauGris();
    expect(t.headStyles.fillColor).toEqual([255, 255, 255]);
    expect(t.alternateRowStyles).toBeUndefined();
  });

  it('applique la police du thème aux tableaux', () => {
    setActiveDocumentTheme({ police: 'serif' });
    expect(tableauGris().styles.font).toBe('times');
  });
});

describe('thème actif et pied de page', () => {
  it('themeDe préfère le thème des réglages au thème actif', () => {
    setActiveDocumentTheme({ police: 'mono' });
    expect(themeDe({ documentTheme: { police: 'serif' } }).police).toBe('serif');
    expect(themeDe({}).police).toBe('mono');
    expect(getActiveDocumentTheme().police).toBe('mono');
  });

  it('le texte de pied de page du cabinet remplace la ligne composée', () => {
    const cabinet = { agencyName: 'AAZS', address: '23 Bd de l’Europe', siret: '102 663 416 00018' };
    expect(agencyFooterLine(cabinet)).toContain('SIRET 102 663 416 00018');
    expect(agencyFooterLine({ ...cabinet, documentTheme: { piedDePageTexte: 'Cabinet X, tous droits réservés' } })).toBe('Cabinet X, tous droits réservés');
  });
});
