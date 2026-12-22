import { describe, expect, it } from 'vitest';
import {
  CONDITIONS_PAR_DEFAUT, choisirModele, colonnesImprimees, configParDefaut, normaliserConfig, normaliserNomModele,
  themeAvecModele, type DocumentModel,
} from '../documentModels';
import { THEME_PAR_DEFAUT } from '../documentTheme';

describe('normaliserConfig', () => {
  it('rend la base intacte pour une configuration vide', () => {
    expect(normaliserConfig('facture', 'classique', {})).toEqual(configParDefaut('facture', 'classique'));
    expect(normaliserConfig('facture', 'moderne', null)).toEqual(configParDefaut('facture', 'moderne'));
  });

  it('la base épurée reprend la facture F-2026-24, les autres restent à bandeau', () => {
    const e = configParDefaut('facture', 'epure');
    expect(e.disposition).toBe('epure');
    expect(e.montantLigneTtc).toBe(true);
    expect(colonnesImprimees(e).map(c => c.libelle)).toEqual(['#', 'Article & Description', 'Quantité', 'Taux', 'Taxe', 'Montant']);
    expect(e.blocs).toMatchObject({ syntheseTaxes: true, expedierA: true, detailAffaire: true, referenceAffaire: false });
    expect(e.conditions).toContain('40 €');
    for (const b of ['classique', 'moderne', 'compact'] as const) {
      expect(configParDefaut('facture', b).disposition).toBe('bandeau');
      expect(configParDefaut('facture', b).blocs.syntheseTaxes).toBe(false);
    }
    // Un modèle enregistré avant la disposition épurée garde la sienne.
    expect(normaliserConfig('facture', 'classique', { titre: 'Facture' }).disposition).toBe('bandeau');
    expect(normaliserConfig('facture', 'classique', { disposition: 'epure' }).disposition).toBe('epure');
    expect(normaliserConfig('facture', 'epure', { disposition: 'autre' }).disposition).toBe('epure');
  });

  it('remplace les valeurs douteuses par celles de la base', () => {
    const c = normaliserConfig('facture', 'classique', {
      titre: '   ', styleTableau: 'fluo', couleurAccent: 'javascript:alert(1)', densite: 'xxl', destinataire: 'haut',
      blocs: { emetteur: 'oui', totalEnLettres: true },
    });
    expect(c.titre).toBe('Facture');
    expect(c.styleTableau).toBe('theme');
    expect(c.couleurAccent).toBeNull();
    expect(c.densite).toBe('normale');
    expect(c.destinataire).toBe('droite');
    expect(c.blocs.emetteur).toBe(true);
    expect(c.blocs.totalEnLettres).toBe(true);
  });

  it('borne les textes et retire les caractères de contrôle', () => {
    const c = normaliserConfig('facture', 'classique', { titre: `Note\nd'honoraires${'x'.repeat(200)}`, piedDePageTexte: 'A\tB', couleurAccent: '#1f3a5f' });
    expect(c.titre.startsWith("Note d'honoraires")).toBe(true);
    expect(c.titre.length).toBeLessThanOrEqual(60);
    expect(c.piedDePageTexte).toBe('A B');
    expect(c.couleurAccent).toBe('#1F3A5F');
  });

  it('ne laisse jamais les conditions de paiement vides', () => {
    expect(normaliserConfig('facture', 'classique', { conditions: '' }).conditions).toBe(CONDITIONS_PAR_DEFAUT);
    expect(normaliserConfig('facture', 'classique', { conditions: 'Paiement à 30 jours.\nPénalités : 3 x taux légal.' }).conditions)
      .toBe('Paiement à 30 jours.\nPénalités : 3 x taux légal.');
  });

  it("garde l'ordre des colonnes reçu, force les obligatoires et complète les absentes", () => {
    const c = normaliserConfig('facture', 'classique', {
      colonnes: [
        { id: 'total_ht', libelle: 'Montant', visible: false },
        { id: 'designation', libelle: '' },
        { id: 'inconnue', visible: true },
        { id: 'total_ht', libelle: 'doublon' },
        { id: 'tva', visible: true },
      ],
    });
    expect(c.colonnes.map(col => col.id)).toEqual(['total_ht', 'designation', 'tva', 'numero', 'quantite', 'prix_unitaire']);
    expect(c.colonnes[0]).toEqual({ id: 'total_ht', libelle: 'Montant', visible: true });
    expect(c.colonnes[1].libelle).toBe('Désignation');
    expect(colonnesImprimees(c).map(col => col.id)).toEqual(['total_ht', 'designation', 'tva', 'quantite', 'prix_unitaire']);
  });
});

describe('choisirModele', () => {
  const modele = (id: string, est_defaut: boolean, titre: string): DocumentModel => ({
    id, type: 'facture', nom: id, base: 'classique', config: { ...configParDefaut('facture'), titre }, est_defaut, revision: 1,
  });
  const modeles = [modele('a', false, 'A'), modele('b', true, 'B')];

  it('prend le modèle retenu par le document, puis le défaut, puis le standard', () => {
    expect(choisirModele(modeles, 'facture', 'a').config.titre).toBe('A');
    expect(choisirModele(modeles, 'facture', 'disparu').config.titre).toBe('B');
    expect(choisirModele(modeles, 'facture').modele?.id).toBe('b');
    const standard = choisirModele([], 'facture');
    expect(standard.modele).toBeNull();
    expect(standard.config).toEqual(configParDefaut('facture'));
  });
});

describe('themeAvecModele et nom', () => {
  it("ne surcharge que l'accent et le style du tableau", () => {
    const theme = { ...THEME_PAR_DEFAUT, couleurAccent: '#112233', styleTableau: 'filets' as const };
    expect(themeAvecModele(theme, { couleurAccent: null, styleTableau: 'theme' })).toEqual(theme);
    expect(themeAvecModele(theme, { couleurAccent: '#445566', styleTableau: 'gris' })).toEqual({ ...theme, couleurAccent: '#445566', styleTableau: 'gris' });
  });

  it('refuse un nom vide', () => {
    expect(normaliserNomModele('  ')).toBeNull();
    expect(normaliserNomModele(' Ma facture ')).toBe('Ma facture');
  });
});
