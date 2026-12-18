// jsPDF/docx are only pulled in when an export actually runs (dynamic
// import below) — they're sizable libraries that shouldn't ship with every
// page that merely links to a meeting export button.
import { wordAvecProprietes } from './documentProperties';
import type { Paragraph, TextRun, ImageRun, Table, TableRow } from 'docx';
import type { Meeting, MeetingAttendee } from '../types';
import { compressImage, type CompressedImage } from './imageCompression';
import { resolveSignedUrl } from './signedStorageUrl';
import type { AgencySettings as BaseAgencySettings } from './proposalExport';
import { drawAgencyFooters, drawPartnerLogos, logosDuBandeau, reglagesEntete } from './pdfLetterhead';
import { partnerLogosParagraph } from './docxPartnerLogos';
import { STYLES_WORD_ARIAL, docxSectionChrome } from './docxRunningHeader';
import { fitInBox, type CroquisExportItem } from './croquis/exportLayout';
import { drawCroquisSection } from './croquis/pdfSection';
import { collectMeetingTasks, formatDueDate, type MeetingTaskAttrs } from './meetingNotesDoc';
import type { JSONContent } from '@tiptap/core';

// ── Public types ──────────────────────────────────────────────────────────────

export type AgencySettings = BaseAgencySettings;

const SUBSECTION_LABELS: Record<string, string> = {
  projet: 'Réunion de projet',
  visite_candidature: 'Visite candidature',
  visite_proposition: 'Visite proposition',
};

// Les anciennes fiches créées depuis une proposition ou un appel d'offres
// étaient systématiquement enregistrées avec type « projet ».
function meetingTypeLabel(meeting: Meeting): string {
  const type = meeting.type === 'projet' && meeting.proposal_id ? 'visite_proposition'
    : meeting.type === 'projet' && meeting.tender_id ? 'visite_candidature'
    : meeting.type;
  return SUBSECTION_LABELS[type] || type;
}

function formatDate(iso: string) {
  if (!iso) return '';
  return new Date(iso).toLocaleDateString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric' });
}

function attendeeName(att: MeetingAttendee): string {
  const c = att.contact;
  if (!c) return 'Inconnu';
  return [c.first_name, c.last_name].filter(Boolean).join(' ') || c.company_name || 'Sans nom';
}

/** Tâches décidées en réunion (blocs « Tâche » des notes), pour le récapitulatif des exports. */
export interface MeetingTaskExportRow { title: string; assignee: string; due: string; status: string }

export function meetingTaskExportRows(meeting: Pick<Meeting, 'notes_doc'>): MeetingTaskExportRow[] {
  return collectMeetingTasks(meeting.notes_doc as JSONContent | undefined).map((task: MeetingTaskAttrs) => ({
    title: task.title,
    assignee: task.assigneeLabel || 'Non attribuée',
    due: formatDueDate(task.dueDate),
    status: task.done ? 'Faite' : 'À faire',
  }));
}

const TASK_COLUMNS: { key: keyof MeetingTaskExportRow; label: string; width: number }[] = [
  { key: 'title', label: 'Tâche', width: 46 },
  { key: 'assignee', label: 'Attribuée à', width: 28 },
  { key: 'due', label: 'Échéance', width: 14 },
  { key: 'status', label: 'État', width: 12 },
];

function sanitizeFilename(name: string) {
  return name.replace(/[^a-zA-Z0-9_\-]/g, '_');
}

// ── PDF export ────────────────────────────────────────────────────────────────

export async function exportMeetingToPDF(
  meeting: Meeting,
  attendees: MeetingAttendee[],
  settings: AgencySettings,
  projectName: string,
  /** Croquis de la réunion (voir src/lib/croquisExport.ts), imprimés après les notes. */
  croquis: readonly CroquisExportItem[] = [],
): Promise<void> {
  const { default: jsPDF } = await import('jspdf');
  const pdf = new jsPDF('p', 'mm', 'a4');
  const pageW = 210;
  const pageH = 297;
  const margin = 18;
  const contentW = pageW - margin * 2;
  let y = margin;

  const newPage = () => { pdf.addPage(); y = margin; };
  const ensureSpace = (h: number) => { if (y + h > pageH - margin - 10) newPage(); };

  const applyFont = (style: 'normal' | 'bold' | 'italic', size: number, hex = '#111827') => {
    pdf.setFont('helvetica', style);
    pdf.setFontSize(size);
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    pdf.setTextColor(r, g, b);
  };

  // ── Header ─────────────────────────────────────────────────────────────────
  const cab = reglagesEntete(settings); // cabinet ou cotraitant mandataire
  let headerH = 20;
  let logoW = 0;

  if (cab.logoUrl) {
    // PNG : un JPEG n'a pas de transparence, le logo sortirait avec un fond noir.
    const logo = await compressImage(cab.logoUrl, 400, 400, 0.92, 'image/png');
    if (logo) {
      const lH = 18;
      logoW = Math.round((logo.w / logo.h) * lH);
      pdf.addImage(logo.dataUrl, 'PNG', margin, y, logoW, lH);
    }
  }

  const textX = margin + (logoW > 0 ? logoW + 6 : 0);
  applyFont('bold', 12);
  pdf.text(cab.agencyName || 'Mon Agence', textX, y + 5);
  applyFont('normal', 8, '#6b7280');
  let infoY = y + 10;
  if (cab.address) { pdf.text(cab.address, textX, infoY); infoY += 4; }
  if (cab.phone) { pdf.text(`Tél : ${cab.phone}`, textX, infoY); infoY += 4; }
  if (cab.email) { pdf.text(cab.email, textX, infoY); infoY += 4; }
  headerH = Math.max(headerH, infoY - y + 2);

  y += headerH;

  // Filet gris, comme l'en-tête des autres documents
  pdf.setDrawColor(209, 213, 219);
  pdf.setLineWidth(0.6);
  pdf.line(margin, y, pageW - margin, y);
  y += 7;
  // Logos du groupement, sous le filet.
  const bandeauBas = drawPartnerLogos(pdf, logosDuBandeau(), margin, y - 4);
  if (bandeauBas !== null) y = bandeauBas + 5;

  // ── Meeting title & meta ───────────────────────────────────────────────────
  applyFont('bold', 16);
  const titleLines = pdf.splitTextToSize(meeting.title, contentW) as string[];
  pdf.text(titleLines, margin, y);
  y += titleLines.length * 8;

  applyFont('normal', 9, '#6b7280');
  const typeLabel = meetingTypeLabel(meeting);
  pdf.text(`${typeLabel}  ·  ${projectName}  ·  ${formatDate(meeting.date)}`, margin, y);
  y += 9;

  // ── Attendees ─────────────────────────────────────────────────────────────
  if (attendees.length > 0) {
    ensureSpace(14);
    applyFont('bold', 10);
    pdf.text('Intervenants', margin, y);
    y += 5;

    const rowH = 7;
    const col1 = 68, col2 = 54;
    const headerRowY = y;

    // Header row background
    pdf.setFillColor(243, 244, 246);
    pdf.rect(margin, y, contentW, rowH, 'F');
    applyFont('bold', 8, '#111827');
    pdf.text('Nom', margin + 2, y + 5);
    pdf.text('Rôle / Entreprise', margin + col1 + 2, y + 5);
    pdf.text('Contact', margin + col1 + col2 + 2, y + 5);
    y += rowH;

    for (let i = 0; i < attendees.length; i++) {
      ensureSpace(rowH + 2);
      const att = attendees[i];
      if (i % 2 === 0) {
        pdf.setFillColor(249, 250, 251);
        pdf.rect(margin, y, contentW, rowH, 'F');
      }
      applyFont('normal', 8);
      const c = att.contact;
      const phone = c?.phone_mobile || c?.phone_work || c?.phone || '';
      const email = c?.email || c?.email_work || '';
      const contactStr = [phone, email].filter(Boolean).join('  ');
      pdf.text((pdf.splitTextToSize(attendeeName(att), col1 - 4) as string[])[0], margin + 2, y + 5);
      pdf.text((pdf.splitTextToSize(att.role || '', col2 - 4) as string[])[0], margin + col1 + 2, y + 5);
      pdf.text((pdf.splitTextToSize(contactStr, contentW - col1 - col2 - 4) as string[])[0], margin + col1 + col2 + 2, y + 5);
      y += rowH;
    }

    // Border around whole table
    pdf.setDrawColor(209, 213, 219);
    pdf.setLineWidth(0.25);
    pdf.rect(margin, headerRowY, contentW, rowH * (attendees.length + 1));
    y += 7;
  }

  // ── Notes ─────────────────────────────────────────────────────────────────
  if (meeting.notes?.trim()) {
    ensureSpace(12);
    applyFont('bold', 10);
    pdf.text('Notes de réunion', margin, y);
    y += 5;
    applyFont('normal', 9);
    const lineH = 5;
    const lines = pdf.splitTextToSize(meeting.notes, contentW) as string[];
    for (const line of lines) {
      ensureSpace(lineH + 1);
      pdf.text(line, margin, y);
      y += lineH;
    }
    y += 5;
  }

  // ── Récapitulatif des tâches (noir et gris, sans fond) ───────────────────────
  const taskRows = meetingTaskExportRows(meeting);
  if (taskRows.length > 0) {
    ensureSpace(16);
    applyFont('bold', 10);
    pdf.text('Tâches décidées', margin, y);
    y += 5;
    const colX: number[] = [];
    let x = margin;
    for (const col of TASK_COLUMNS) { colX.push(x); x += (contentW * col.width) / 100; }
    const drawHeader = () => {
      applyFont('bold', 8, '#111827');
      TASK_COLUMNS.forEach((col, i) => pdf.text(col.label, colX[i] + 1, y + 4));
      y += 6;
      pdf.setDrawColor(17, 24, 39);
      pdf.setLineWidth(0.3);
      pdf.line(margin, y, margin + contentW, y);
      y += 1;
    };
    drawHeader();
    const lineH = 4;
    for (const row of taskRows) {
      applyFont('normal', 8, '#111827');
      const cells = TASK_COLUMNS.map(col => pdf.splitTextToSize(row[col.key], (contentW * col.width) / 100 - 2) as string[]);
      const rowH = Math.max(...cells.map(c => c.length)) * lineH + 3;
      ensureSpace(rowH + 1);
      cells.forEach((lines, i) => lines.forEach((line, j) => {
        applyFont('normal', 8, TASK_COLUMNS[i].key === 'title' ? '#111827' : '#374151');
        pdf.text(line, colX[i] + 1, y + 4 + j * lineH);
      }));
      y += rowH;
      pdf.setDrawColor(209, 213, 219);
      pdf.setLineWidth(0.2);
      pdf.line(margin, y, margin + contentW, y);
    }
    y += 7;
  }

  // ── Croquis ───────────────────────────────────────────────────────────────
  if (croquis.length > 0) {
    y = drawCroquisSection(pdf, croquis, {
      x: margin,
      y,
      contentW,
      bottomLimit: pageH - margin - 10,
      topOfNewPage: margin,
      newPage: () => { newPage(); return y; },
      headingHeight: 8,
      drawHeading: (top) => {
        applyFont('bold', 10);
        pdf.text(`Croquis (${croquis.length})`, margin, top);
        return top + 6;
      },
    });
  }

  // ── Photos grid ───────────────────────────────────────────────────────────
  const photos = meeting.photos || [];
  if (photos.length > 0) {
    ensureSpace(14);
    applyFont('bold', 10);
    pdf.text(`Photos (${photos.length})`, margin, y);
    y += 6;

    const COLS = 3;
    const GAP = 3;
    const thumbW = (contentW - GAP * (COLS - 1)) / COLS; // ~55mm
    const captionH = 4.5;

    let col = 0;
    let rowY = y;

    for (const photo of photos) {
      // Estimate row height before loading image
      const thumbH = thumbW * 0.75;
      const slotH = thumbH + captionH + GAP;

      if (col === 0) {
        ensureSpace(slotH + 2);
        rowY = y;
      }

      // meeting-photos is a private bucket — photo.file_url is a stable
      // reference, not a directly fetchable URL (see src/lib/signedStorageUrl.ts).
      const signedPhotoUrl = await resolveSignedUrl(photo.file_url).catch(() => null);
      const compressed = signedPhotoUrl ? await compressImage(signedPhotoUrl, 360, 270, 0.65) : null;
      if (compressed) {
        const aspect = compressed.h / compressed.w;
        const actualH = thumbW * aspect;
        const x = margin + col * (thumbW + GAP);

        // White background + subtle border
        pdf.setFillColor(248, 248, 248);
        pdf.roundedRect(x - 0.5, rowY - 0.5, thumbW + 1, actualH + 1, 1, 1, 'F');
        pdf.addImage(compressed.dataUrl, 'JPEG', x, rowY, thumbW, actualH);

        if (photo.caption) {
          applyFont('italic', 7, '#6b7280');
          pdf.text((pdf.splitTextToSize(photo.caption, thumbW) as string[])[0], x, rowY + actualH + 3);
        }

        // Advance to next cell
        col++;
        if (col >= COLS) {
          col = 0;
          // Move y past this row
          y = rowY + thumbW * 0.75 + captionH + GAP + 2;
          rowY = y;
        }
      }
    }
    // If last row wasn't complete
    if (col > 0) {
      y = rowY + thumbW * 0.75 + captionH + GAP + 2;
    }
  }

  // ── Pied de page du cabinet sur chaque page (adresse, SIRET, P1|2) ─────────
  drawAgencyFooters(pdf, settings, { title: meeting.title, margin });

  const filename = `reunion_${sanitizeFilename(meeting.title)}_${meeting.date}.pdf`;
  pdf.save(filename);
}

// ── DOCX export ───────────────────────────────────────────────────────────────

// docx transformation values are in pixels (library handles EMU conversion internally)
// 1 inch = 96px; 1mm ≈ 3.78px at 96dpi
const MM_TO_PX = 3.78;

export async function exportMeetingToDocx(
  meeting: Meeting,
  attendees: MeetingAttendee[],
  settings: AgencySettings,
  projectName: string,
  /** Croquis de la réunion (voir src/lib/croquisExport.ts), insérés après les notes. */
  croquis: readonly CroquisExportItem[] = [],
): Promise<void> {
  const {
    Document, Packer, Paragraph, TextRun, ImageRun, Table, TableRow, TableCell,
    WidthType, BorderStyle, ShadingType,
  } = await import('docx');

  const NO_BORDER = {
    top: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    bottom: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    left: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    right: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
  };

  const typeLabel = meetingTypeLabel(meeting);

  // ── Logo ─────────────────────────────────────────────────────────────────
  const cab = reglagesEntete(settings); // cabinet ou cotraitant mandataire
  const logoChildren: (TextRun | ImageRun)[] = [];
  if (cab.logoUrl) {
    const logo = await compressImage(cab.logoUrl, 400, 400, 0.92, 'image/png');
    if (logo) {
      const targetH = 40; // px
      const targetW = Math.round((logo.w / logo.h) * targetH);
      logoChildren.push(new ImageRun({
        type: 'png',
        data: logo.buffer,
        transformation: { width: targetW, height: targetH },
      }));
    }
  }
  if (logoChildren.length === 0) {
    logoChildren.push(new TextRun({ text: cab.agencyName || 'Agence', bold: true, size: 28 }));
  }

  const bandeauLogos = await partnerLogosParagraph();

  // ── Agency info paragraphs ───────────────────────────────────────────────
  const agencyParagraphs: Paragraph[] = [
    new Paragraph({ children: logoChildren }),
    ...(cab.agencyName
      ? [new Paragraph({ children: [new TextRun({ text: cab.agencyName, bold: true, size: 24 })] })]
      : []),
    ...(cab.address
      ? [new Paragraph({ children: [new TextRun({ text: cab.address, size: 18, color: '6B7280' })] })]
      : []),
    ...(cab.phone
      ? [new Paragraph({ children: [new TextRun({ text: `Tél : ${cab.phone}`, size: 18, color: '6B7280' })] })]
      : []),
    ...(cab.email
      ? [new Paragraph({ children: [new TextRun({ text: cab.email, size: 18, color: '6B7280' })] })]
      : []),
    ...(bandeauLogos ? [bandeauLogos] : []),
  ];

  // ── Attendees table ───────────────────────────────────────────────────────
  const attendeeRows: TableRow[] = [];
  if (attendees.length > 0) {
    attendeeRows.push(
      new TableRow({
        children: [
          new TableCell({
            children: [new Paragraph({ children: [new TextRun({ text: 'Nom', bold: true, size: 18 })] })],
            shading: { type: ShadingType.SOLID, color: 'EFF6FF' },
            width: { size: 34, type: WidthType.PERCENTAGE },
          }),
          new TableCell({
            children: [new Paragraph({ children: [new TextRun({ text: 'Rôle / Entreprise', bold: true, size: 18 })] })],
            shading: { type: ShadingType.SOLID, color: 'EFF6FF' },
            width: { size: 33, type: WidthType.PERCENTAGE },
          }),
          new TableCell({
            children: [new Paragraph({ children: [new TextRun({ text: 'Contact', bold: true, size: 18 })] })],
            shading: { type: ShadingType.SOLID, color: 'EFF6FF' },
            width: { size: 33, type: WidthType.PERCENTAGE },
          }),
        ],
      }),
    );
    attendees.forEach((att, i) => {
      const c = att.contact;
      const phone = c?.phone_mobile || c?.phone_work || c?.phone || '';
      const email = c?.email || c?.email_work || '';
      const shading = i % 2 === 0
        ? { type: ShadingType.SOLID, color: 'F9FAFB' }
        : undefined;
      attendeeRows.push(
        new TableRow({
          children: [
            new TableCell({ children: [new Paragraph({ children: [new TextRun({ text: attendeeName(att), size: 18 })] })], shading, width: { size: 34, type: WidthType.PERCENTAGE } }),
            new TableCell({ children: [new Paragraph({ children: [new TextRun({ text: att.role || '', size: 18 })] })], shading, width: { size: 33, type: WidthType.PERCENTAGE } }),
            new TableCell({ children: [new Paragraph({ children: [new TextRun({ text: [phone, email].filter(Boolean).join('  '), size: 18 })] })], shading, width: { size: 33, type: WidthType.PERCENTAGE } }),
          ],
        }),
      );
    });
  }

  // ── Récapitulatif des tâches : en-tête en gras souligné, sans fond ─────────
  const taskRows = meetingTaskExportRows(meeting);
  const taskBorder = (color: string, size: number) => ({ style: BorderStyle.SINGLE, size, color });
  const NONE = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' };
  const taskTableChildren: (Paragraph | Table)[] = taskRows.length ? [
    new Paragraph({
      spacing: { before: 200, after: 160 },
      children: [new TextRun({ text: 'Tâches décidées', bold: true, size: 24 })],
    }),
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      borders: { top: NONE, left: NONE, right: NONE, bottom: NONE, insideVertical: NONE, insideHorizontal: taskBorder('D1D5DB', 4) },
      rows: [
        new TableRow({
          tableHeader: true,
          children: TASK_COLUMNS.map(col => new TableCell({
            width: { size: col.width, type: WidthType.PERCENTAGE },
            borders: { bottom: taskBorder('111827', 8), top: NONE, left: NONE, right: NONE },
            children: [new Paragraph({ children: [new TextRun({ text: col.label, bold: true, size: 18 })] })],
          })),
        }),
        ...taskRows.map(row => new TableRow({
          children: TASK_COLUMNS.map(col => new TableCell({
            width: { size: col.width, type: WidthType.PERCENTAGE },
            children: [new Paragraph({ children: [new TextRun({ text: row[col.key], size: 18, color: col.key === 'title' ? '111827' : '374151' })] })],
          })),
        })),
      ],
    }),
    new Paragraph({ children: [], spacing: { after: 280 } }),
  ] : [];

  // ── Photo grid (3 per row) ────────────────────────────────────────────────
  const photoSectionChildren: (Paragraph | Table)[] = [];
  const photos = meeting.photos || [];

  if (photos.length > 0) {
    photoSectionChildren.push(new Paragraph({
      children: [new TextRun({ text: `Photos (${photos.length})`, bold: true, size: 24 })],
      spacing: { before: 400, after: 200 },
    }));

    // Target: ~57mm per column at A4 (usable ~170mm with 2x20mm margins, 3 cols + 2x3mm gaps → 54mm each)
    const THUMB_W_MM = 54;
    const THUMB_W_PX = Math.round(THUMB_W_MM * MM_TO_PX); // ~204px

    // Compress all photos first
    const compressedPhotos: Array<{ img: CompressedImage; caption?: string } | null> = [];
    for (const photo of photos) {
      // meeting-photos is a private bucket — photo.file_url is a stable
      // reference, not a directly fetchable URL (see src/lib/signedStorageUrl.ts).
      const signedPhotoUrl = await resolveSignedUrl(photo.file_url).catch(() => null);
      const img = signedPhotoUrl ? await compressImage(signedPhotoUrl, 360, 270, 0.65) : null;
      compressedPhotos.push(img ? { img, caption: photo.caption } : null);
    }

    const COLS = 3;
    for (let i = 0; i < compressedPhotos.length; i += COLS) {
      const chunk = compressedPhotos.slice(i, i + COLS);
      // Pad to COLS
      while (chunk.length < COLS) chunk.push(null);

      const cells = chunk.map(item => {
        const cellChildren: Paragraph[] = [];
        if (item) {
          const aspect = item.img.h / item.img.w;
          const thumbW = THUMB_W_PX;
          const thumbH = Math.round(thumbW * aspect);
          cellChildren.push(new Paragraph({
            children: [
              new ImageRun({
                type: 'jpg',
                data: item.img.buffer,
                transformation: { width: thumbW, height: thumbH },
              }),
            ],
          }));
          if (item.caption) {
            cellChildren.push(new Paragraph({
              children: [new TextRun({ text: item.caption, italics: true, size: 16, color: '6B7280' })],
            }));
          }
        } else {
          cellChildren.push(new Paragraph({ children: [] }));
        }
        return new TableCell({
          children: cellChildren,
          borders: NO_BORDER,
          width: { size: 33, type: WidthType.PERCENTAGE },
        });
      });

      photoSectionChildren.push(new Table({
        rows: [new TableRow({ children: cells })],
        width: { size: 100, type: WidthType.PERCENTAGE },
        borders: {
          top: { style: BorderStyle.NONE, size: 0 },
          bottom: { style: BorderStyle.NONE, size: 0 },
          left: { style: BorderStyle.NONE, size: 0 },
          right: { style: BorderStyle.NONE, size: 0 },
          insideHorizontal: { style: BorderStyle.NONE, size: 0 },
          insideVertical: { style: BorderStyle.NONE, size: 0 },
        },
      }));
      // Spacing between rows
      photoSectionChildren.push(new Paragraph({ children: [], spacing: { after: 120 } }));
    }
  }

  // ── Croquis : un titre, puis l'image dans la largeur utile (A4, marges de 2,5 cm ≈ 590 px) ─────────
  const croquisChildren: Paragraph[] = [];
  if (croquis.length > 0) {
    croquisChildren.push(new Paragraph({
      spacing: { before: 400, after: 200 },
      children: [new TextRun({ text: `Croquis (${croquis.length})`, bold: true, size: 24 })],
    }));
    for (const item of croquis) {
      const box = fitInBox(item.width, item.height, 590, 520);
      if (box.w <= 0) continue;
      croquisChildren.push(new Paragraph({
        keepNext: true,
        spacing: { before: 160, after: 60 },
        children: [new TextRun({ text: item.title || 'Croquis', bold: true, size: 20, color: '111827' })],
      }));
      croquisChildren.push(new Paragraph({
        spacing: { after: 240 },
        border: Object.fromEntries((['top', 'bottom', 'left', 'right'] as const).map(side => [side, { style: BorderStyle.SINGLE, size: 4, color: 'D1D5DB', space: 2 }])),
        children: [new ImageRun({
          type: item.mime === 'image/png' ? 'png' : 'jpg',
          data: item.bytes,
          transformation: { width: Math.round(box.w), height: Math.round(box.h) },
        })],
      }));
    }
  }

  // ── Assemble document ─────────────────────────────────────────────────────
  const doc = new Document({
    styles: STYLES_WORD_ARIAL,
    sections: [{
      // L'en-tête du corps ne sert que la première page ; les suivantes portent une ligne.
      ...await docxSectionChrome({ agencyName: cab.agencyName, documentTitle: meeting.title }),
      children: [
        // Agency header
        ...agencyParagraphs,

        // Separator (bottom border on empty paragraph)
        new Paragraph({
          border: { bottom: { style: BorderStyle.SINGLE, size: 8, color: '2563EB' } },
          spacing: { before: 160, after: 280 },
          children: [],
        }),

        // Meeting title
        new Paragraph({
          spacing: { after: 80 },
          children: [new TextRun({ text: meeting.title, bold: true, size: 40, color: '111827' })],
        }),

        // Type · project · date
        new Paragraph({
          spacing: { after: 360 },
          children: [
            new TextRun({ text: `${typeLabel}  ·  ${projectName}  ·  ${formatDate(meeting.date)}`, size: 18, color: '6B7280' }),
          ],
        }),

        // Intervenants
        ...(attendees.length > 0 ? [
          new Paragraph({
            spacing: { before: 200, after: 160 },
            children: [new TextRun({ text: 'Intervenants', bold: true, size: 24 })],
          }),
          new Table({
            rows: attendeeRows,
            width: { size: 100, type: WidthType.PERCENTAGE },
          }),
          new Paragraph({ children: [], spacing: { after: 320 } }),
        ] : []),

        // Notes
        ...(meeting.notes?.trim() ? [
          new Paragraph({
            spacing: { before: 200, after: 160 },
            children: [new TextRun({ text: 'Notes de réunion', bold: true, size: 24 })],
          }),
          ...meeting.notes.split('\n').map(line =>
            new Paragraph({
              children: [new TextRun({ text: line, size: 20 })],
              spacing: { after: 80 },
            }),
          ),
          new Paragraph({ children: [], spacing: { after: 280 } }),
        ] : []),

        // Tâches décidées
        ...taskTableChildren,

        // Croquis
        ...croquisChildren,

        // Photos
        ...photoSectionChildren,
      ],
    }],
  });

  const blob = await wordAvecProprietes(await Packer.toBlob(doc), { titre: meeting.title, settings, categorie: 'Compte rendu' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `reunion_${sanitizeFilename(meeting.title)}_${meeting.date}.docx`;
  a.click();
  URL.revokeObjectURL(a.href);
}
