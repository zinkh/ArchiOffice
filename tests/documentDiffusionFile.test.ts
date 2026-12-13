// Choix pièce jointe ou lien d'une diffusion, sur l'espace de stockage du cabinet (faux drive en mémoire).
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { fakeSupabaseAdmin, makeTenant, connectExternalStorage, getTestApp } from './testServer';
import { memoryDrive } from '../server/externalStorage/memoryProvider';
import { createBusinessFileStore } from '../server/externalStorage/storeBusinessFile';
import { prepareDiffusionFile, DIFFUSION_ATTACHMENT_MAX_BYTES } from '../server/documentDiffusionMail';

beforeAll(async () => { await getTestApp(); });
beforeEach(() => { memoryDrive.reset(); });

async function storedDoc(size: number) {
  const tenantId = makeTenant();
  connectExternalStorage(tenantId);
  const { storeBusinessFile } = createBusinessFileStore({
    supabaseAdmin: fakeSupabaseAdmin,
    uploadToStorage: async () => { throw new Error('hors sujet'); },
    deleteFromStorage: async () => {},
    checkStorageQuota: async () => {},
  });
  const stored = await storeBusinessFile({ tenantId, bucket: 'documents', folderPath: ['26014 - Villa', 'PRO'], fileName: 'Plan.pdf', supabasePath: `${tenantId}/x.pdf` }, Buffer.from('abcdef'), 'application/pdf');
  return { tenantId, doc: { name: 'Plan.pdf', file_url: stored.fileUrl, mime_type: 'application/pdf', size_bytes: size } };
}

describe('prepareDiffusionFile (espace du cabinet)', () => {
  it('joint le fichier quand il est petit', async () => {
    const { tenantId, doc } = await storedDoc(6);
    const file = await prepareDiffusionFile(fakeSupabaseAdmin, tenantId, doc);
    expect(file.kind).toBe('attachment');
    if (file.kind === 'attachment') expect(file.content.toString()).toBe('abcdef');
  });

  it('donne un lien signé quand il dépasse 10 Mo', async () => {
    process.env.MAIL_ENCRYPTION_KEY ||= Buffer.alloc(32, 1).toString('base64');
    const { tenantId, doc } = await storedDoc(DIFFUSION_ATTACHMENT_MAX_BYTES + 1);
    const file = await prepareDiffusionFile(fakeSupabaseAdmin, tenantId, doc);
    expect(file.kind).toBe('link');
    if (file.kind === 'link') {
      expect(file.url).toContain('/api/storage/external/');
      expect(file.validDays).toBe(7);
    }
  });
});
