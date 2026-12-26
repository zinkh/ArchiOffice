import { beforeAll, describe, expect, it, vi } from 'vitest';
import { jsPDF } from 'jspdf';
import request from 'supertest';
import { findScannedPages, pageRanges, scannedPagesNote } from '../packages/archioffice-agents/src/server/scannedPages';
import { extractKnowledgeDocText } from '../packages/archioffice-agents/src/server/context';
import { extractDocumentText } from '../packages/archioffice-agents/src/server/documentTextExtraction';
import { indexRagDocument } from '../server/rag/worker';
import { fakeSupabaseAdmin, makeTenant, makeUser, authHeader, getTestApp } from './testServer';

/** Images d'un pixel : seule leur présence sur la page compte. */
const IMAGES = {
  png: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAAAAAEAAH2FzhVAAAAAElFTkSuQmCC',
  jpeg: 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=',
};

beforeAll(async () => { await getTestApp(); }, 60_000);

/** Texte en page 1, scan PNG en page 2, page blanche en 3, scan JPEG en 4, texte et logo en 5. */
async function mixedPdf() {
  const pdf = new jsPDF();
  const prose = 'Cahier des clauses techniques particulières du lot couverture. '.repeat(3);
  pdf.text(pdf.splitTextToSize(prose, 180), 10, 20);
  pdf.addPage();
  pdf.addImage(IMAGES.png, 'PNG', 10, 10, 190, 270);
  pdf.addPage();
  pdf.addPage();
  pdf.addImage(IMAGES.jpeg, 'JPEG', 10, 10, 190, 270);
  pdf.addPage();
  pdf.addImage(IMAGES.png, 'PNG', 10, 10, 20, 20);
  pdf.text(pdf.splitTextToSize(prose, 180), 10, 50);
  return Buffer.from(pdf.output('arraybuffer'));
}

const storageWith = (buffer: Buffer) => ({
  from: () => ({ download: async () => ({ data: new Blob([new Uint8Array(buffer)]), error: null }) }),
});

describe('pages scannées d’un PDF mixte', () => {
  it('repère les pages en image sans texte, pas les pages blanches ni illustrées', async () => {
    expect(await findScannedPages(await mixedPdf())).toEqual([2, 4]);
  });

  it('ne signale rien sur un PDF illisible', async () => {
    expect(await findScannedPages(Buffer.from('pas un PDF'))).toEqual([]);
  });

  it('résume les pages en plages', () => {
    expect(pageRanges([2, 3, 4, 9])).toBe('2-4, 9');
    expect(pageRanges(Array.from({ length: 40 }, (_, i) => i * 2 + 1))).toMatch(/, 29 et d’autres$/);
    expect(scannedPagesNote([])).toBe('');
  });

  it('prévient les agents, à la lecture d’une pièce comme d’une connaissance', async () => {
    const buffer = await mixedPdf();
    const db = { storage: storageWith(buffer) };
    const doc = { name: 'CCTP.pdf', file_url: 'https://x.supabase.co/storage/v1/object/public/documents/t/CCTP.pdf' };

    const knowledge = await extractKnowledgeDocText(db, 't', doc, false);
    const { note } = await extractDocumentText('CCTP.pdf', 'application/pdf', buffer);

    expect(knowledge).toMatch(/^\[Pages scannées non lues : 2, 4\./);
    expect(note).toMatch(/^\[Pages scannées non lues : 2, 4\./);
  });

  it('les nomme dans les réglages de la recherche', async () => {
    const tenant = makeTenant({ rag_external_embeddings_enabled: false });
    const { token } = makeUser(tenant, 'admin');
    const id = crypto.randomUUID();
    const documentId = crypto.randomUUID();
    const row = { id, tenant_id: tenant, document_id: documentId, source_version: 1, indexed_version: null, status: 'queued', attempts: 0 };
    fakeSupabaseAdmin.seed('documents', [{ id: documentId, tenant_id: tenant, name: 'CCTP.pdf', version: 1,
      file_url: 'https://x.supabase.co/storage/v1/object/public/documents/t/CCTP.pdf' }]);
    fakeSupabaseAdmin.seed('rag_documents', [row]);
    const buffer = await mixedPdf();
    const storage = vi.spyOn(fakeSupabaseAdmin.storage, 'from').mockReturnValue(storageWith(buffer).from() as never);

    await indexRagDocument(fakeSupabaseAdmin, row);
    storage.mockRestore();
    const res = await request(await getTestApp()).get('/api/rag/settings').set(authHeader(token));

    expect(res.body.partial_documents).toEqual([
      { document_id: documentId, name: 'CCTP.pdf', reason: 'Pages scannées non indexées : 2, 4.' },
    ]);
    expect(fakeSupabaseAdmin.getTable('rag_chunks').filter(c => c.rag_document_id === id).map(c => c.page_number))
      .toEqual([1, 5]);
  });
});
