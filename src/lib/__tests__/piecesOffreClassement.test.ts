import { describe, expect, it } from 'vitest';
import { classerOffreRecue, offresRecues, type OffreFichierRecu, type PieceRecue } from '../offresRecues';
import { choisirBordereau, classerPiece, grouperParNature, natureDe } from '../piecesOffreClassement';

const piece = (chemin: string, archive?: string): PieceRecue => ({ chemin, archive, file: new File(['x'], chemin.split('/').pop()!) });

describe('classerPiece', () => {
  it.each([
    ['DPGF lot 03.xlsx', 'financier'], ['Devis.pdf', 'financier'], ["Acte d'engagement signé.pdf", 'financier'],
    ['Offre.pdf', 'financier'], ['Offre technique.pdf', 'technique'], ['Mémoire technique.pdf', 'technique'],
    ['Fiches techniques carrelage.pdf', 'technique'], ['Planning.pdf', 'technique'], ['Références chantiers.pdf', 'technique'],
    ['Kbis 2026.pdf', 'administratif'], ['Attestation décennale.pdf', 'administratif'], ['DC1.pdf', 'administratif'],
    ['Fiche SIRET.pdf', 'administratif'], ['scan001.pdf', 'autre'],
  ])('%s : %s', (nom, nature) => {
    expect(classerPiece(nom)).toBe(nature);
  });

  it('le nom du fichier passe avant le dossier, qui sert quand le nom est muet', () => {
    expect(classerPiece('Pièces administratives/scan.pdf')).toBe('administratif');
    expect(classerPiece('Offre/Technique/scan.pdf')).toBe('technique');
    expect(classerPiece('Offre/Kbis.pdf')).toBe('administratif');
  });
  it('un dossier « Offre » ne dit rien de ce qu’il contient', () => {
    expect(classerPiece('Offre/scan.pdf')).toBe('autre');
  });
});

describe('natureDe et classerOffreRecue', () => {
  it('le choix de l’architecte l’emporte sur le nom', () => {
    const o = { id: 'a', nom: 'Kbis.pdf' } as OffreFichierRecu;
    expect(natureDe(o)).toBe('administratif');
    const suivante = classerOffreRecue({ offres_recues_fichiers: [o, { ...o, id: 'b' }] }, 'a', 'technique');
    expect(offresRecues(suivante).map(natureDe)).toEqual(['technique', 'administratif']);
  });
});

describe('grouperParNature', () => {
  it('suit l’ordre d’affichage et omet les groupes vides', () => {
    const g = grouperParNature(['Kbis.pdf', 'scan.pdf', 'devis.pdf'], classerPiece);
    expect(g.map(x => [x.nature, x.pieces])).toEqual([['financier', ['devis.pdf']], ['administratif', ['Kbis.pdf']], ['autre', ['scan.pdf']]]);
  });
});

describe('choisirBordereau', () => {
  it('propose le DPGF trouvé dans un ZIP', () => {
    const r = choisirBordereau([piece('Offre/Mémoire.pdf', 'a.zip'), piece('Offre/Références.xlsx', 'a.zip'), piece('Offre/DPGF lot 3.xlsx', 'a.zip')]);
    expect(r.bordereau?.chemin).toBe('Offre/DPGF lot 3.xlsx');
  });
  it('un tableur déposé seul passe avant ceux du ZIP', () => {
    const r = choisirBordereau([piece('DPGF.xlsx', 'a.zip'), piece('chiffrage.xlsx')]);
    expect(r.bordereau?.chemin).toBe('chiffrage.xlsx');
  });
  it('un DPGF par lot : rien n’est choisi, l’ambiguïté est signalée', () => {
    expect(choisirBordereau([piece('DPGF lot 3.xlsx', 'a.zip'), piece('DPGF lot 4.xlsx', 'a.zip')])).toEqual({ bordereau: null, ambigu: true });
  });
  it('ne propose pas un tableur technique ou administratif d’un ZIP', () => {
    expect(choisirBordereau([piece('Planning.xlsx', 'a.zip')])).toEqual({ bordereau: null, ambigu: false });
    expect(choisirBordereau([piece('devis.pdf')])).toEqual({ bordereau: null, ambigu: false });
  });
  it('un seul tableur au nom muet dans le ZIP est proposé', () => {
    expect(choisirBordereau([piece('lot03.xlsx', 'a.zip')]).bordereau?.chemin).toBe('lot03.xlsx');
  });
});
