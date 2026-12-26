// Structure-preserving extraction for regulatory texts, CCTP, DPGF and CR.
// Offsets are stable for a given source and never invent page numbers.
export interface RagChunk { ordinal: number; content: string; section_title: string | null; page_number: number | null }

const TARGET = 1500;
const OVERLAP = 180;
// Garde-fous contre un fichier aberrant, pas une limite d'usage : environ un
// millier de pages de texte. Tout dépassement est signalé (`truncated`).
export const MAX_CHARS = 3_000_000;
export const MAX_CHUNKS = 2500;
const HEADING_RE = /^(?:lot\s*\d+[\w.-]*|chapitre\s+\d+[\w.-]*|article\s+\d+[\w.-]*|\d+(?:\.\d+){1,5}\s+\S|[A-ZÀ-ÖØ-Ý][A-ZÀ-ÖØ-Ý\s-]{8,})/i;

export function chunkRagText(input: string): RagChunk[] {
  return chunkRagDocument(input).chunks;
}

const normalize = (value: string) => String(value || '').replace(/\r\n?/g, '\n').replace(/[^\S\n]+/g,' ').trim();

/**
 * `pages` (texte par page physique d'un PDF) remplace `input` : un passage ne
 * chevauche alors jamais deux pages, pour que la page citée soit exacte.
 */
export function chunkRagDocument(input: string, pages?: Map<number, string>): { chunks: RagChunk[]; truncated: boolean } {
  const segments: Array<{ page: number | null; text: string }> = pages?.size
    ? [...pages].sort(([a], [b]) => a - b).map(([page, value]) => ({ page, text: normalize(value) }))
    : [{ page: null, text: normalize(input) }];
  const chunks: RagChunk[] = [];
  let page: number | null = null;
  let section: string | null = null;
  let current = '';
  const flush = () => {
    if (!current.trim()) return;
    chunks.push({ ordinal: chunks.length, content: current.trim(), section_title: section, page_number: page });
    current = '';
  };
  const addParagraph = (para: string) => {
    const first = para.split('\n')[0].slice(0,160).trim();
    if (first.length < 120 && HEADING_RE.test(first)) {
      if (current.length > TARGET / 2) flush();
      section = first;
    }
    // Split exceptionally long paragraphs without losing text or indexing huge blobs.
    let rest = para;
    while (rest) {
      const room = TARGET - current.length - (current ? 2 : 0);
      if (room < 180) {
        const tail = current.slice(-OVERLAP);
        flush();
        current = tail;
        continue;
      }
      if (rest.length <= room) {
        current += (current ? '\n\n' : '') + rest;
        rest = '';
      } else {
        let split = rest.lastIndexOf(' ', room);
        if (split < Math.floor(room * .6)) split = room;
        current += (current ? '\n\n' : '') + rest.slice(0,split);
        rest = rest.slice(split).trimStart();
        const tail = current.slice(-OVERLAP);
        flush();
        current = tail;
      }
    }
  };
  let room = MAX_CHARS;
  let cut = false;
  for (const segment of segments) {
    if (chunks.length > MAX_CHUNKS) break;
    if (segment.text.length > room) cut = true;
    const text = segment.text.slice(0, room);
    room -= text.length;
    page = segment.page;
    for (const para of text.split(/\n\s*\n|(?<=\.)\n(?=\d+(?:\.\d+)*\s)/).map(p => p.trim()).filter(Boolean)) {
      if (chunks.length > MAX_CHUNKS) break;
      addParagraph(para);
    }
    flush();
  }
  return {
    chunks: chunks.slice(0, MAX_CHUNKS),
    truncated: cut || chunks.length > MAX_CHUNKS,
  };
}
