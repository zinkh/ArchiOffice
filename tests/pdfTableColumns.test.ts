import { expect, it } from 'vitest';
import { jsPDF } from 'jspdf';
import { extractKnowledgeDocText } from '../packages/archioffice-ai/src/documentReading';

it('les colonnes d’un tableau PDF ne sont pas collées, page par page', async () => {
  const pdf = new jsPDF(), pages = new Map<number, string>(), prose = 'Hypothèses de calcul de la charpente, selon les plans de structure remis. '.repeat(3);
  pdf.text(pdf.splitTextToSize(prose, 180), 10, 20); pdf.text('Poutre du hall', 10, 60); pdf.text('160 x 360 mm', 80, 60); pdf.text('GL24h', 140, 60);
  const buffer = Buffer.from(pdf.output('arraybuffer')), db = { storage: { from: () => ({ download: async () => ({ data: new Blob([new Uint8Array(buffer)]), error: null }) }) } };
  await extractKnowledgeDocText(db, 't', { name: 'note.pdf', file_url: 'https://x.supabase.co/storage/v1/object/public/documents/t/note.pdf' }, false, pages);
  expect(pages.get(1)).toContain('Poutre du hall 160 x 360 mm GL24h'); expect(pages.get(1)).toContain('Hypothèses de calcul de la charpente, selon');
});
