import { createHash } from 'node:crypto';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as XLSX from 'xlsx';
import { chunkRagDocument, MAX_CHARS, MAX_CHUNKS } from '../server/rag/chunks';
import { embedTexts } from '../server/rag/embeddings';
import { indexRagDocument, TRUNCATED_WARNING, SCAN_PARTIAL_WARNING } from '../server/rag/worker';
import { rasterizeFirstPages, partialScanNote } from '../packages/archioffice-agents/src/server/ocr';
import request from 'supertest';
import { extractDocumentSource } from '../server/knowledge/documentSource';
import { fakeSupabaseAdmin, makeTenant, makeUser, authHeader, getTestApp } from './testServer';

const source = vi.hoisted(() => ({ text: '', buffer: null as Buffer | null, pages: [] as string[] }));

vi.mock('@zinkh/archioffice-agents/server', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  extractKnowledgeDocText: async (...args: unknown[]) => {
    const pages = args[4] as Map<number, string> | undefined;
    source.pages.forEach((content, i) => pages?.set(i + 1, content));
    return source.pages.length ? source.pages.join('\n\n') : source.text;
  },
  readStorageObject: async () => (source.buffer ? { buffer: source.buffer, contentType: '' } : null),
}));

/** Environ 330 000 caractères : au-delà de l'ancien plafond de 160 passages. */
const longText = () =>
  Array.from({ length: 5000 }, (_, i) => `Poste ${i} : mise en oeuvre soignée de l'ouvrage décrit.`).join('\n\n') +
  '\n\nDERNIER ARTICLE : étanchéité de la toiture-terrasse.';

function seed(extra: Record<string, unknown> = {}) {
  const tenant = makeTenant({ rag_external_embeddings_enabled: false });
  const id = crypto.randomUUID();
  const documentId = crypto.randomUUID();
  fakeSupabaseAdmin.seed('documents', [{ id: documentId, tenant_id: tenant, name: 'CCTP.pdf', file_url: 'x', version: 1 }]);
  const row = { id, tenant_id: tenant, document_id: documentId, source_version: 1, indexed_version: null, status: 'queued', attempts: 0, ...extra };
  fakeSupabaseAdmin.seed('rag_documents', [row]);
  return { id, row };
}

const chunksOf = (id: string) => fakeSupabaseAdmin.getTable('rag_chunks').filter(c => c.rag_document_id === id);
const stored = (id: string) => fakeSupabaseAdmin.getTable('rag_documents').find(d => d.id === id)!;

beforeAll(async () => { await getTestApp(); }, 60_000);
beforeEach(() => { source.text = ''; source.buffer = null; source.pages = []; });

describe('numéros de page', () => {
  const pages = () => new Map([
    [1, 'CHAPITRE GÉNÉRALITÉS\n\nObjet du marché.'],
    [3, 'Étanchéité de la toiture-terrasse. '.repeat(120)],
    [4, 'Menuiseries extérieures.'],
  ]);

  it('donne à chaque passage la page dont il vient, sans mélanger deux pages', () => {
    const { chunks } = chunkRagDocument('', pages());

    expect([...new Set(chunks.map(c => c.page_number))]).toEqual([1, 3, 4]);
    expect(chunks.filter(c => c.page_number === 3).length).toBeGreaterThan(1);
    expect(chunks.find(c => c.page_number === 4)!.content).toBe('Menuiseries extérieures.');
    expect(chunks.map(c => c.ordinal)).toEqual(chunks.map((_, i) => i));
  });

  it('signale aussi un PDF paginé trop long', () => {
    const long = new Map([[1, 'a '.repeat(MAX_CHARS / 2)], [2, 'DERNIÈRE PAGE']]);

    expect(chunkRagDocument('', long).truncated).toBe(true);
  });

  it('enregistre la page dans l’index', async () => {
    source.pages = ['Page de garde.', 'Couverture en zinc à joint debout.'];
    const { id, row } = seed();

    await indexRagDocument(fakeSupabaseAdmin, row);

    expect(chunksOf(id).map(c => c.page_number)).toEqual([1, 2]);
  });

  it('laisse la page vide quand le document n’est pas paginé', async () => {
    source.text = 'Compte rendu de réunion.';
    const { id, row } = seed();

    await indexRagDocument(fakeSupabaseAdmin, row);

    expect(chunksOf(id).map(c => c.page_number)).toEqual([null]);
  });
});

describe('découpage des longs documents', () => {
  it('garde la fin d’un document qui dépasse 160 passages', () => {
    const { chunks, truncated } = chunkRagDocument(longText());

    expect(chunks.length).toBeGreaterThan(160);
    expect(chunks.at(-1)!.content).toContain('DERNIER ARTICLE');
    expect(truncated).toBe(false);
  });

  it('signale un document qui dépasse le plafond de sécurité', () => {
    const { chunks, truncated } = chunkRagDocument('Texte technique '.repeat(MAX_CHARS / 10));

    expect(chunks.length).toBeLessThanOrEqual(MAX_CHUNKS);
    expect(truncated).toBe(true);
  });
});

describe('indexation des longs documents', () => {
  it('réindexe un document tronqué par l’ancien découpage, texte inchangé', async () => {
    source.text = longText();
    const oldDigest = createHash('sha256').update(source.text).digest('hex');
    const { id, row } = seed({ indexed_version: 1, content_sha256: oldDigest });

    await indexRagDocument(fakeSupabaseAdmin, row);

    expect(chunksOf(id).at(-1)!.content).toContain('DERNIER ARTICLE');
  });

  it('note la troncature, et la conserve à la réindexation suivante', async () => {
    source.text = 'Texte technique '.repeat(MAX_CHARS / 10);
    const { id, row } = seed();

    await indexRagDocument(fakeSupabaseAdmin, row);
    expect(stored(id).last_error).toBe(TRUNCATED_WARNING);

    stored(id).status = 'queued';
    await indexRagDocument(fakeSupabaseAdmin, { ...stored(id) });
    expect(stored(id).last_error).toBe(TRUNCATED_WARNING);
  });
});

describe('PDF scanné lu en partie', () => {
  const render = (total: number) => async (_: Buffer, max: number) => Array.from({ length: Math.min(total, max) }, () => Buffer.from('p'));

  it('sait qu’il reste des pages au-delà de la limite, et seulement alors', async () => {
    expect((await rasterizeFirstPages(Buffer.alloc(0), 5, render(12)))).toMatchObject({ truncated: true, pages: { length: 5 } });
    expect((await rasterizeFirstPages(Buffer.alloc(0), 5, render(5)))).toMatchObject({ truncated: false, pages: { length: 5 } });
  });

  it('avertit le cabinet dans les réglages, en nommant le document', async () => {
    source.text = `${partialScanNote(5)}\n\nProcès-verbal de réception.`;
    const { id, row } = seed();
    const tenant = row.tenant_id;
    const { token } = makeUser(tenant, 'admin');

    await indexRagDocument(fakeSupabaseAdmin, row);
    const res = await request(await getTestApp()).get('/api/rag/settings').set(authHeader(token));

    expect(stored(id).last_error).toBe(SCAN_PARTIAL_WARNING);
    expect(res.body.partial_total).toBe(1);
    expect(res.body.partial_documents).toEqual([{ document_id: row.document_id, name: 'CCTP.pdf', reason: SCAN_PARTIAL_WARNING }]);
  });
});

describe('classeurs Excel', () => {
  const workbook = () => {
    const book = XLSX.utils.book_new();
    for (let s = 1; s <= 12; s++) {
      const rows = Array.from({ length: 600 }, (_, i) => [`Feuille ${s} ligne ${i}`, 'Désignation de l’ouvrage']);
      XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), `Lot ${s}`);
    }
    return XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
  };
  const doc = { id: 'd', name: 'DPGF.xlsx', file_url: 'x' };

  it('lit toutes les feuilles en entier pour l’index', async () => {
    source.buffer = workbook();

    const { text } = await extractDocumentSource({}, 't', doc, { full: true });

    expect(text).toContain('Feuille 12 ligne 599');
  });

  it('garde l’extrait borné pour les autres usages', async () => {
    source.buffer = workbook();

    const { text } = await extractDocumentSource({}, 't', doc);

    expect(text).not.toContain('Feuille 12 ');
  });
});

describe('embeddings d’un long document', () => {
  const ok = () => new Response(JSON.stringify({ data: [{ index: 0, embedding: Array(1024).fill(0) }] }));

  it('réessaie après une limite de débit', async () => {
    vi.stubEnv('MISTRAL_API_KEY', 'test');
    const request = vi.fn().mockResolvedValueOnce(new Response('', { status: 429 })).mockResolvedValueOnce(ok());

    const vectors = await embedTexts(['a'], request as unknown as typeof fetch, { retries: 2, delayMs: 0 });

    expect(vectors).toHaveLength(1);
    expect(request).toHaveBeenCalledTimes(2);
    vi.unstubAllEnvs();
  });
});
