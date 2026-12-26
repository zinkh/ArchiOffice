// Export PDF d'un tableau d'étude : une page paysage (A4 ou A3 selon l'étendue), à la charte du
// cabinet, en nuances de gris ; les images sont la seule couleur. Pagination « P1|1 ».
import type { AgencySettings } from './proposalExport';
import { drawAgencyFooters, drawAgencyHeader, loadLogoDataUrl } from './pdfLetterhead';
import { anchorPoint, studyBounds, type StudyNode, type StudyScene } from './studyBoard';

export interface StudyPdfImage { fileUrl?: string | null; externalUrl?: string | null; title: string }

export interface StudyPdfInput {
  title: string;
  scene: StudyScene;
  images: ReadonlyMap<string, StudyPdfImage>;
  project: { name: string; code?: string };
  settings: AgencySettings;
}

const MARGIN = 12;
const FOOTER_RESERVE = 15;
/** Au-delà de cette étendue (en unités du tableau), la page passe en A3. */
const A3_FROM = 1600;
/** Une unité du tableau (1 px à 100 %) en millimètres, plafond pour ne pas grossir un petit tableau. */
const MAX_SCALE = 0.264;
const PT_PER_MM = 72 / 25.4;
const TEXT_PX = { s: 13, m: 16, l: 28 } as const;
const TONES: { fill: [number, number, number]; text: [number, number, number] }[] = [
  { fill: [255, 255, 255], text: [17, 24, 39] },
  { fill: [232, 232, 232], text: [17, 24, 39] },
  { fill: [55, 55, 55], text: [255, 255, 255] },
];

/** Recadrage « cover » : jsPDF ne sait pas rogner une image. */
function cropCover(dataUrl: string, ratio: number): Promise<string | null> {
  return new Promise(resolve => {
    const el = new Image();
    el.onload = () => {
      const wider = el.width / el.height > ratio;
      const sw = wider ? el.height * ratio : el.width;
      const sh = wider ? el.height : el.width / ratio;
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(sw));
      canvas.height = Math.max(1, Math.round(sh));
      const ctx = canvas.getContext('2d');
      if (!ctx) return resolve(null);
      ctx.drawImage(el, (el.width - sw) / 2, (el.height - sh) / 2, sw, sh, 0, 0, canvas.width, canvas.height);
      try { resolve(canvas.toDataURL('image/jpeg', 0.85)); } catch { resolve(null); }
    };
    el.onerror = () => resolve(null);
    el.src = dataUrl;
  });
}

async function loadImage(ref: string, ratio: number): Promise<string | null> {
  // Chargé à la demande : planRender embarque pdf.js.
  const { loadPhotoDataUrl } = await import('./planRender');
  const loaded = await loadPhotoDataUrl(ref, 1600);
  return loaded ? cropCover(loaded.dataUrl, ratio) : null;
}

function drawText(doc: any, node: StudyNode, box: { x: number; y: number; w: number; h: number }, scale: number, centered: boolean) {
  if (!node.text) return;
  const size = node.size ?? (node.type === 'text' ? 'm' : 's');
  const fontSize = TEXT_PX[size] * scale * PT_PER_MM;
  doc.setFont('helvetica', node.type === 'text' && size === 'l' ? 'bold' : 'normal');
  doc.setFontSize(fontSize);
  const padding = node.type === 'text' ? 0 : 8 * scale;
  const lines = doc.splitTextToSize(node.text, Math.max(1, box.w - padding * 2)) as string[];
  const lineH = (fontSize / PT_PER_MM) * 1.25;
  const visible = lines.slice(0, Math.max(1, Math.floor((box.h - padding * 2) / lineH)));
  const top = centered ? box.y + (box.h - visible.length * lineH) / 2 : box.y + padding;
  visible.forEach((line, i) => {
    doc.text(line, centered ? box.x + box.w / 2 : box.x + padding, top + i * lineH, { baseline: 'top', align: centered ? 'center' : 'left' });
  });
}

export async function buildStudyBoardPdf({ title, scene, images, project, settings }: StudyPdfInput): Promise<any> {
  const { default: jsPDF } = await import('jspdf');
  const bounds = studyBounds(scene);
  const format = bounds && Math.max(bounds.w, bounds.h) > A3_FROM ? 'a3' : 'a4';
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const letterhead = {
    title: 'Tableau d’étude', subtitle: project.name, reference: project.code,
    margin: MARGIN, logo: await loadLogoDataUrl(settings.logoUrl),
  };
  let top = drawAgencyHeader(doc, settings, letterhead) + 3;
  doc.setFont('helvetica', 'bold'); doc.setFontSize(13); doc.setTextColor(17, 24, 39);
  doc.text(title, MARGIN, top);
  top += 5;

  if (bounds) {
    const areaW = pageW - MARGIN * 2;
    const areaH = pageH - FOOTER_RESERVE - top;
    const scale = Math.min(MAX_SCALE, areaW / bounds.w, areaH / bounds.h);
    const offsetX = MARGIN + (areaW - bounds.w * scale) / 2;
    const px = (x: number) => offsetX + (x - bounds.x) * scale;
    const py = (y: number) => top + (y - bounds.y) * scale;

    for (const node of scene.nodes) {
      const box = { x: px(node.x), y: py(node.y), w: node.w * scale, h: node.h * scale };
      doc.setDrawColor(180, 180, 180);
      doc.setLineWidth(0.25);
      if (node.type === 'image') {
        const image = images.get(`${node.source}:${node.refId}`);
        const ref = image?.fileUrl || image?.externalUrl;
        const picture = ref ? await loadImage(ref, box.w / box.h) : null;
        if (picture) {
          doc.addImage(picture, 'JPEG', box.x, box.y, box.w, box.h, undefined, 'FAST');
        } else {
          // Jamais omise en silence : un cadre légendé tient la place.
          doc.setFillColor(243, 244, 246); doc.rect(box.x, box.y, box.w, box.h, 'F');
          doc.setFont('helvetica', 'italic'); doc.setFontSize(7); doc.setTextColor(107, 114, 128);
          doc.text('Image indisponible', box.x + box.w / 2, box.y + box.h / 2, { align: 'center' });
        }
        doc.rect(box.x, box.y, box.w, box.h);
        continue;
      }
      const tone = TONES[node.tone ?? (node.type === 'note' ? 1 : 0)];
      if (node.type !== 'text') {
        doc.setFillColor(...tone.fill);
        if (node.type === 'shape') { doc.setDrawColor(17, 24, 39); doc.setLineWidth(0.35); }
        if (node.shape === 'ellipse') doc.ellipse(box.x + box.w / 2, box.y + box.h / 2, box.w / 2, box.h / 2, 'FD');
        else doc.rect(box.x, box.y, box.w, box.h, 'FD');
      }
      doc.setTextColor(...(node.type === 'text' ? TONES[0].text : tone.text));
      drawText(doc, node, box, scale, node.type === 'shape');
    }

    const byId = new Map(scene.nodes.map(n => [n.id, n]));
    for (const edge of scene.edges) {
      const from = byId.get(edge.source);
      const to = byId.get(edge.target);
      if (!from || !to) continue;
      const a = anchorPoint(from, to, edge.sourceHandle);
      const b = anchorPoint(to, from, edge.targetHandle);
      const [x1, y1, x2, y2] = [px(a.x), py(a.y), px(b.x), py(b.y)];
      doc.setDrawColor(17, 24, 39); doc.setFillColor(17, 24, 39); doc.setLineWidth(0.35);
      doc.line(x1, y1, x2, y2);
      const angle = Math.atan2(y2 - y1, x2 - x1);
      const head = 2.4;
      doc.triangle(
        x2, y2,
        x2 - head * Math.cos(angle - 0.4), y2 - head * Math.sin(angle - 0.4),
        x2 - head * Math.cos(angle + 0.4), y2 - head * Math.sin(angle + 0.4),
        'F',
      );
    }
  }

  drawAgencyFooters(doc, settings, letterhead);
  return doc;
}

export async function exportStudyBoardToPDF(input: StudyPdfInput): Promise<void> {
  const doc = await buildStudyBoardPdf(input);
  const clean = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w-]+/g, '_');
  doc.save(`Tableau_${clean(input.project.code || '')}_${clean(input.title)}.pdf`);
}
