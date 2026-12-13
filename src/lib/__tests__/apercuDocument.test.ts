import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import {
  APERCU_MAX_COLONNES, APERCU_MAX_LIGNES, feuillesApercu, mimeApercu, paragraphesApercu, paragraphesDocx, paragraphesOdt, typeApercu,
} from '../apercuDocument';

describe('typeApercu', () => {
  it('lit le format sur l’extension, quelle que soit la casse', () => {
    expect(typeApercu('Offre.PDF')).toBe('pdf');
    expect(typeApercu('plan.jpeg')).toBe('image');
    expect(typeApercu('DPGF lot 02.xlsx')).toBe('tableur');
    expect(typeApercu('bordereau.ods')).toBe('tableur');
    expect(typeApercu('memoire.docx')).toBe('texte');
    expect(typeApercu('memoire.odt')).toBe('texte');
  });

  it('retombe sur le type MIME quand le nom n’a pas d’extension connue', () => {
    expect(typeApercu('offre', 'application/pdf')).toBe('pdf');
    expect(typeApercu('photo', 'image/png')).toBe('image');
  });

  it('ne promet pas un aperçu pour les formats non lisibles', () => {
    expect(typeApercu('plan.dwg')).toBe('inconnu');
    expect(typeApercu('archive.zip')).toBe('inconnu');
    expect(typeApercu('ancien.doc')).toBe('inconnu');
    expect(typeApercu('vecteur.svg', 'image/svg+xml')).toBe('inconnu');
  });
});

describe('mimeApercu', () => {
  it('impose le type du PDF et des images : un fichier mal nommé ne devient pas une page web', () => {
    expect(mimeApercu('offre.pdf', 'text/html')).toBe('application/pdf');
    expect(mimeApercu('photo.jpg')).toBe('image/jpeg');
    expect(mimeApercu('logo.png')).toBe('image/png');
  });
});

describe('paragraphesDocx / paragraphesOdt', () => {
  it('assemble le texte d’un paragraphe Word, tabulations comprises, et décode les entités', () => {
    const xml = '<w:body><w:p><w:r><w:t>Lot 02</w:t></w:r><w:r><w:tab/></w:r><w:r><w:t xml:space="preserve"> Gros &amp; second œuvre</w:t></w:r></w:p><w:p></w:p><w:p><w:r><w:t>Total</w:t></w:r></w:p></w:body>';
    expect(paragraphesDocx(xml)).toEqual(['Lot 02\t Gros & second œuvre', 'Total']);
  });

  it('assemble paragraphes et titres OpenDocument, espaces et retours compris', () => {
    const xml = '<office:text><text:h>Titre</text:h><text:p>Prix<text:s text:c="2"/>HT<text:line-break/>net</text:p><text:p/></office:text>';
    expect(paragraphesOdt(xml)).toEqual(['Titre', 'Prix HT\nnet']);
  });
});

describe('feuillesApercu', () => {
  const classeur = (feuilles: Record<string, unknown[][]>) => {
    const wb = XLSX.utils.book_new();
    for (const [nom, lignes] of Object.entries(feuilles)) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(lignes), nom);
    return XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
  };

  it('rend chaque feuille avec ses lignes en texte, sans les feuilles vides', async () => {
    const data = classeur({ DPGF: [['Art.', 'Désignation', 'P.U.'], ['1.1', 'Dépose', 12.5]], Vide: [] });
    const feuilles = await feuillesApercu(data);
    expect(feuilles.map(f => f.nom)).toEqual(['DPGF']);
    expect(feuilles[0].lignes[0]).toEqual(['Art.', 'Désignation', 'P.U.']);
    expect(feuilles[0].lignes[1][1]).toBe('Dépose');
    expect(feuilles[0].tronquee).toBe(false);
  });

  it('borne les lignes et les colonnes et le dit', async () => {
    const lignes = Array.from({ length: APERCU_MAX_LIGNES + 20 }, (_, i) => [`ligne ${i}`]);
    const large = [Array.from({ length: APERCU_MAX_COLONNES + 5 }, (_, i) => `c${i}`)];
    const [longue] = await feuillesApercu(classeur({ L: lignes }));
    expect(longue.lignes).toHaveLength(APERCU_MAX_LIGNES);
    expect(longue.tronquee).toBe(true);
    const [etroite] = await feuillesApercu(classeur({ C: large }));
    expect(etroite.lignes[0]).toHaveLength(APERCU_MAX_COLONNES);
    expect(etroite.tronquee).toBe(true);
  });
});

describe('paragraphesApercu', () => {
  it('lit le texte d’un fichier docx', async () => {
    const zip = new JSZip();
    zip.file('word/document.xml', '<w:document><w:body><w:p><w:r><w:t>Mémoire technique</w:t></w:r></w:p></w:body></w:document>');
    const data = await zip.generateAsync({ type: 'arraybuffer' });
    expect(await paragraphesApercu(data, 'memoire.docx')).toEqual({ paragraphes: ['Mémoire technique'], tronque: false });
  });

  it('rend une liste vide quand le contenu attendu est absent', async () => {
    const zip = new JSZip();
    zip.file('autre.xml', '<x/>');
    const data = await zip.generateAsync({ type: 'arraybuffer' });
    expect(await paragraphesApercu(data, 'vide.odt')).toEqual({ paragraphes: [], tronque: false });
  });
});
