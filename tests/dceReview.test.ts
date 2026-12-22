import { expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { extractKnowledgeDocText } from '../packages/archioffice-agents/src/server/context';
import { verifyFindings } from '../server/dceReview';

it('retrouve la page physique du PDF et rejette les citations inventées ou attribuées au mauvais fichier', async () => {
  const pdf = await PDFDocument.create();
  const first = pdf.addPage();
  for (let i = 0; i < 10; i++) first.drawText('Reglement de la consultation et conditions de participation', { x: 20, y: 700 - 25 * i });
  const excerpt = 'La visite sur site est obligatoire.';
  pdf.addPage().drawText(excerpt, { x: 20, y: 600 });
  const data = new Blob([new Uint8Array(await pdf.save({ useObjectStreams: false }))], { type: 'application/pdf' });
  const storage = { from: () => ({ download: async () => ({ data }) }) };
  const pages = new Map<number, string>();
  const doc = { name: 'RC.pdf', file_url: 'https://example.test/object/public/test/rc.pdf' };
  const text = await extractKnowledgeDocText({ storage }, 'tenant', doc, false, pages);
  expect(text).toContain(excerpt);
  const item = { topic: 'visit', source: 1, excerpt, page: 9 };
  const review = verifyFindings([item, item, { ...item, source: 2 }, { ...item, excerpt: 'La visite est facultative.' }], [
    { id: 'rc', name: doc.name, text: text!, pages },
    { id: 'ccap', name: 'CCAP.pdf', text: 'Autre document', pages: new Map() },
  ]);
  expect(review).toEqual({ findings: [{ topic: 'visit', documentId: 'rc', document: 'RC.pdf', page: 2, excerpt }], unverified: 2 });
});

it('ne déduit aucune page si la citation se répète ou si le texte a été tronqué', () => {
  const excerpt = 'Le mémoire technique est limité à 20 pages.';
  const item = { topic: 'format', source: 1, excerpt };
  const source = { id: '1', name: 'RC.pdf', text: excerpt, pages: new Map([[1, excerpt], [2, excerpt]]) };
  expect(verifyFindings([item], [source]).findings[0].page).toBeNull();
  expect(verifyFindings([item], [{ ...source, text: 'Début du document' }]).findings).toEqual([]);
});
