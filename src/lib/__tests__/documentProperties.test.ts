import { afterEach, describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import {
  appliquerProprietesClasseur, appliquerProprietesPdf, proprietesPdfExistantes, appXmlAvecProprietes, coreXmlAvecProprietes, identiteCabinet,
  libelleAffaire, libellePhase, officeAvecProprietes, proprietesDocument, setActiveAffaire, setActiveAgencySettings,
} from '../documentProperties';
import { readDocumentMetadata } from '../documentMetadata';

const CABINET = {
  agencyName: "Atelier d'Architecture Zoméno Sektaoui",
  address: '23 Bd de l’Europe 54500 Vandœuvre-lès-Nancy',
  siret: '102 663 416 00018',
  oaNumber: 'S26332',
  vatNumber: 'FR31102663416',
  architectName: 'Khaldoun Sektaoui',
};
const AFFAIRE = { nom: 'Résidence des Tilleuls', numero: '24-012', phase: 'DCE', client: 'Commune de Nancy' };

afterEach(() => { setActiveAgencySettings(null); setActiveAffaire(null); });

describe('proprietesDocument', () => {
  it('renseigne le cabinet et l’affaire', () => {
    const p = proprietesDocument({ titre: 'Compte rendu n°3', settings: CABINET, affaire: AFFAIRE, categorie: 'Compte rendu' });
    expect(p.titre).toBe('Compte rendu n°3');
    expect(p.auteur).toBe(CABINET.agencyName);
    expect(p.societe).toBe(CABINET.agencyName);
    expect(p.responsable).toBe('Khaldoun Sektaoui');
    expect(p.sujet).toBe('Affaire 24-012 Résidence des Tilleuls, phase DCE (Dossier de consultation des entreprises)');
    expect(p.motsCles).toEqual(['Compte rendu', 'Résidence des Tilleuls', '24-012', 'DCE', 'Commune de Nancy', CABINET.agencyName, 'OA S26332']);
    expect(p.description).toContain('SIRET 102 663 416 00018');
    expect(p.description).toContain('Ordre des architectes S26332');
    expect(p.description).toContain('TVA FR31102663416');
    expect(p.description).not.toMatch(/—/);
  });

  it('lit le cabinet et l’affaire actifs, et les oublie quand l’écran se ferme', () => {
    setActiveAgencySettings(CABINET);
    setActiveAffaire(AFFAIRE);
    expect(proprietesDocument({ titre: 'Visa', settings: {} }).motsCles).toContain('24-012');
    expect(proprietesDocument({ titre: 'Liste', affaire: null }).sujet).toBe('Liste');
    setActiveAffaire(null);
    const p = proprietesDocument({ titre: 'Visa' });
    expect(p.sujet).toBe('Visa');
    expect(p.auteur).toBe(CABINET.agencyName);
  });

  it('reste utilisable sans réglages', () => {
    const p = proprietesDocument({ titre: '' });
    expect(p.titre).toBe('Document');
    expect(p.auteur).toBe('ArchiOffice');
    expect(p.description).toBe('');
  });

  it('libellés de phase et d’affaire', () => {
    expect(libellePhase('apd')).toBe('APD (Avant-projet définitif)');
    expect(libellePhase('Général')).toBe('');
    expect(libellePhase('Phase libre')).toBe('Phase libre');
    expect(libelleAffaire({ nom: 'Maison B' })).toBe('Affaire Maison B');
    expect(identiteCabinet({ agencyName: 'AAZS', siret: '1' })).toBe('AAZS, SIRET 1');
  });
});

describe('docProps Office', () => {
  const p = proprietesDocument({ titre: 'CCTP <Lot 1> & 2', settings: CABINET, affaire: AFFAIRE });

  it('remplace les valeurs existantes et échappe le XML', () => {
    const core = '<cp:coreProperties xmlns:cp="x" xmlns:dc="y"><dc:creator>Un-named</dc:creator><cp:lastModifiedBy>Un-named</cp:lastModifiedBy></cp:coreProperties>';
    const out = coreXmlAvecProprietes(core, p);
    expect(out).not.toContain('Un-named');
    expect(out).toContain('<dc:title>CCTP &lt;Lot 1&gt; &amp; 2</dc:title>');
    expect(out.match(/<dc:creator>/g)).toHaveLength(1);
    const app = appXmlAvecProprietes('<Properties xmlns="z"/>', p);
    expect(app).toContain(`<Company>Atelier d&apos;Architecture Zoméno Sektaoui</Company>`);
    expect(app).toContain('<Manager>Khaldoun Sektaoui</Manager>');
    expect(app.endsWith('</Properties>')).toBe(true);
  });

  it('un fichier Word généré par docx relu par la GED donne le cabinet', async () => {
    const { Document, Packer, Paragraph } = await import('docx');
    const brut = await Packer.toBlob(new Document({ sections: [{ children: [new Paragraph('x')] }] }));
    const fichier = await officeAvecProprietes(brut, p);
    const octets = new Uint8Array(await fichier.arrayBuffer());
    const meta = await readDocumentMetadata(octets, 'cctp.docx');
    expect(meta?.author).toBe(CABINET.agencyName);
    expect(meta?.organization).toBe(CABINET.agencyName);
    expect(meta?.title).toBe('CCTP <Lot 1> & 2');
    const zip = await JSZip.loadAsync(octets);
    expect(await zip.file('docProps/core.xml')!.async('string')).toContain('<cp:keywords>Résidence des Tilleuls, 24-012');
  });

  it('un fichier illisible repart tel quel', async () => {
    const brut = new Blob(['pas un zip']);
    expect(await officeAvecProprietes(brut, p)).toBe(brut);
  });
});

describe('PDF et Excel', () => {
  it('complète un PDF sans écraser une valeur posée par le générateur', async () => {
    const { jsPDF } = await import('jspdf');
    const pdf = new jsPDF();
    pdf.setProperties({ keywords: 'ACTE_ENGAGEMENT' });
    appliquerProprietesPdf(pdf, proprietesDocument({ titre: 'Visa n°2', settings: CABINET, affaire: AFFAIRE }));
    const meta = await readDocumentMetadata(pdf.output('arraybuffer'), 'visa.pdf');
    expect(meta?.author).toBe(CABINET.agencyName);
    expect(meta?.title).toBe('Visa n°2');
    expect(proprietesPdfExistantes(pdf as any).keywords).toBe('ACTE_ENGAGEMENT');
    expect(proprietesPdfExistantes(pdf as any).subject).toContain('Résidence des Tilleuls');
  });

  it('renseigne un classeur ExcelJS', async () => {
    const { Workbook } = await import('exceljs');
    const wb = new Workbook();
    wb.addWorksheet('A');
    appliquerProprietesClasseur(wb, proprietesDocument({ titre: 'Suivi VISA', settings: CABINET, affaire: AFFAIRE }));
    const buf = await wb.xlsx.writeBuffer();
    const meta = await readDocumentMetadata(new Uint8Array(buf as ArrayBuffer), 'visa.xlsx');
    expect(meta?.author).toBe(CABINET.agencyName);
    expect(meta?.organization).toBe(CABINET.agencyName);
    expect(meta?.lastModifiedBy).toBe('Khaldoun Sektaoui');
    expect(meta?.title).toBe('Suivi VISA');
  });
});
