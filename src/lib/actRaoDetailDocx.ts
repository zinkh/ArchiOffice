// Rendu Word du rapport d'analyse des offres détaillé : parcourt les mêmes blocs que le PDF (`actRaoDetail.ts`), pour que le
// .docx modifiable porte exactement le contenu du PDF. Charte du cabinet : logo et coordonnées sur la première page, ligne
// réduite ensuite, pied de page avec l'adresse et pagination « P1|2 ».
import { wordAvecProprietes } from './documentProperties';
import type { AgencySettings } from './proposalExport';
import { agencyFooterLine, loadLogoDataUrl, reglagesEntete } from './pdfLetterhead';
import { STYLES_WORD_ARIAL, docxSectionChrome } from './docxRunningHeader';
import type { MiseEnPageAct } from './actMiseEnPage';
import type { RaoDetaille } from './actRaoDetail';

export async function construireDocxRaoDetaille(
  rao: RaoDetaille, projectName: string, settings: AgencySettings, mep: MiseEnPageAct,
): Promise<Blob> {
  const {
    Document, Packer, Paragraph, TextRun, ImageRun, PageNumber, AlignmentType, BorderStyle, HeadingLevel,
    Table, TableRow, TableCell, WidthType, ShadingType,
  } = await import('docx');
  type Para = InstanceType<typeof Paragraph>;
  type Tab = InstanceType<typeof Table>;

  const cab = reglagesEntete(settings);
  const logo = await loadLogoDataUrl(cab.logoUrl);
  const entete: Para[] = [];
  if (logo) {
    const h = 40;
    const data = Uint8Array.from(atob(logo.dataUrl.split(',')[1]), c => c.charCodeAt(0));
    entete.push(new Paragraph({ children: [new ImageRun({ type: 'png', data, transformation: { width: Math.round((logo.width / logo.height) * h), height: h } })] }));
  }
  entete.push(
    new Paragraph({ children: [new TextRun({ text: cab.agencyName || '', bold: true, size: 20, color: '111827' })] }),
    new Paragraph({
      border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: 'D1D5DB' } },
      spacing: { after: 120 },
      children: [new TextRun({ text: [cab.address, cab.phone ? `Tél : ${cab.phone}` : '', cab.email].filter(Boolean).join('  ·  '), size: 15, color: '6B7280' })],
    }),
  );
  const pied: Para[] = [
    new Paragraph({ border: { top: { style: BorderStyle.SINGLE, size: 4, color: 'D1D5DB' } }, children: [new TextRun({ text: agencyFooterLine(settings), size: 13, color: '6B7280' })] }),
    new Paragraph({ alignment: AlignmentType.RIGHT, children: [
      new TextRun({ text: 'P', bold: true, size: 15, color: '111827' }),
      new TextRun({ children: [PageNumber.CURRENT], bold: true, size: 15, color: '111827' }),
      new TextRun({ text: '|', bold: true, size: 15, color: '111827' }),
      new TextRun({ children: [PageNumber.TOTAL_PAGES], bold: true, size: 15, color: '111827' }),
    ] }),
  ];

  const filet = { style: BorderStyle.SINGLE, size: 4, color: 'D1D5DB' };
  const bordures = { top: filet, bottom: filet, left: filet, right: filet };

  const enfants: (Para | Tab)[] = [
    new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 200, after: 60 }, children: [new TextRun({ text: rao.titre, bold: true, size: 28, color: '111827' })] }),
    new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 200 }, children: [new TextRun({ text: projectName, size: 21, color: '6B7280' })] }),
  ];

  let sautEnAttente = false;
  const saut = () => { const v = sautEnAttente; sautEnAttente = false; return v; };

  for (const b of rao.blocs) {
    switch (b.t) {
      case 'chapitre':
        enfants.push(new Paragraph({
          heading: HeadingLevel.HEADING_1, pageBreakBefore: saut(), keepNext: true, spacing: { before: 320, after: 120 },
          border: { bottom: { style: BorderStyle.SINGLE, size: 8, color: '3C3C3C', space: 2 } },
          children: [new TextRun({ text: b.texte, bold: true, size: 26, color: '111827' })],
        }));
        break;
      case 'titre2':
        enfants.push(new Paragraph({
          heading: HeadingLevel.HEADING_2, pageBreakBefore: saut(), keepNext: true, spacing: { before: 220, after: 80 },
          children: [new TextRun({ text: b.texte, bold: true, size: 22, color: '111827' })],
        }));
        break;
      case 'titre3':
        enfants.push(new Paragraph({
          heading: HeadingLevel.HEADING_3, keepNext: true, spacing: { before: 160, after: 60 },
          children: [new TextRun({ text: b.texte, bold: true, size: 20, color: '111827' })],
        }));
        break;
      case 'texte':
        enfants.push(new Paragraph({ pageBreakBefore: saut(), spacing: { after: 80 }, children: [new TextRun({ text: b.texte, bold: b.gras, size: 20, color: '111827' })] }));
        break;
      case 'puces':
        for (const item of b.items) {
          enfants.push(new Paragraph({
            bullet: { level: 0 }, spacing: { after: 40 },
            children: [new TextRun({ text: item, size: 20, color: '111827' })],
          }));
        }
        break;
      case 'tableau': {
        const droite = new Set(b.droite ?? []);
        const accent = new Set(b.accent ?? []);
        // La première colonne (noms) prend plus de place : sans cela, un nom d'entreprise se coupe en plein mot.
        const total = mep.orientation === 'paysage' ? 13958 : 9026;
        const n = b.entete.length;
        const premiere = n > 2 ? Math.round(total * 0.34) : Math.round(total * 0.5);
        const largeurs = b.entete.map((_, i) => (i === 0 ? premiere : Math.round((total - premiere) / Math.max(1, n - 1))));
        const cellule = (texte: string, i: number, style: { entete?: boolean; gras?: boolean; fond?: string }) => new TableCell({
          width: { size: largeurs[i], type: WidthType.DXA },
          borders: bordures,
          shading: style.entete ? { type: ShadingType.CLEAR, fill: '3C3C3C' } : style.fond ? { type: ShadingType.CLEAR, fill: style.fond } : undefined,
          children: texte.split('\n').map(t => new Paragraph({
            alignment: droite.has(i) ? AlignmentType.RIGHT : AlignmentType.LEFT,
            children: [new TextRun({ text: t, bold: style.entete || style.gras, size: 17, color: style.entete ? 'FFFFFF' : '111827' })],
          })),
        });
        enfants.push(new Table({
          width: { size: total, type: WidthType.DXA },
          columnWidths: largeurs,
          rows: [
            new TableRow({ tableHeader: true, children: b.entete.map((e, i) => cellule(e, i, { entete: true })) }),
            ...b.lignes.map((l, r) => new TableRow({
              cantSplit: true,
              children: l.map((c, i) => cellule(c, i, accent.has(r) ? { gras: true, fond: 'E1E1E1' } : {})),
            })),
            ...(b.pied ? [new TableRow({ children: b.pied.map((c, i) => cellule(c, i, { gras: true, fond: 'E1E1E1' })) })] : []),
          ],
        }), new Paragraph({ spacing: { after: 80 }, children: [] }));
        break;
      }
      case 'saisie': {
        enfants.push(new Paragraph({ spacing: { before: 60, after: 40 }, children: [new TextRun({ text: `${b.libelle} :`, size: 18, color: '6B7280' })] }));
        for (let i = 0; i < b.lignes; i++) {
          enfants.push(new Paragraph({
            spacing: { before: 200 },
            border: { bottom: { style: BorderStyle.SINGLE, size: 4, color: 'D1D5DB' } },
            children: [],
          }));
        }
        break;
      }
      case 'saut':
        if (b.force || mep.sautsDePage) sautEnAttente = true;
        break;
    }
  }

  const section = {
    ...await docxSectionChrome({ agencyName: cab.agencyName, documentTitle: rao.titre, firstHeader: entete, footer: pied, orientation: mep.orientation }),
    children: enfants,
  };
  return wordAvecProprietes(await Packer.toBlob(new Document({ styles: STYLES_WORD_ARIAL, sections: [section] })), { titre: rao.titre, settings, categorie: 'Rapport d\u2019analyse des offres' });
}
