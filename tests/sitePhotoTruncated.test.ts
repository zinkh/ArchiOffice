import { describe, it, expect } from 'vitest';
import express from 'express';
import request from 'supertest';
import { handleSingleSitePhotoUpload, isTruncatedUploadError, SITE_PHOTO_RETRY_AFTER_SECONDS } from '../server/imageUpload';

// Un corps multipart tronqué (connexion coupée en route) n'est pas un refus du fichier : le serveur répond 408
// + Retry-After et le client (src/lib/offlineQueue.ts) renvoie la photo au lieu de la classer en échec définitif.
describe('envoi de photo interrompu en route', () => {
  const app = express();
  app.post('/photo', handleSingleSitePhotoUpload('file'), (_req, res) => { res.status(201).json({ ok: true }); });

  it('reconnaît les erreurs de corps tronqué de busboy', () => {
    expect(isTruncatedUploadError(new Error('Unexpected end of form'))).toBe(true);
    expect(isTruncatedUploadError(new Error('Unexpected end of multipart data'))).toBe(true);
    expect(isTruncatedUploadError(new Error('Type de fichier non autorisé.'))).toBe(false);
  });

  it('répond 408 avec Retry-After quand le formulaire s\'arrête avant la fin', async () => {
    const boundary = '----test';
    const truncated = `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="p.png"\r\nContent-Type: image/png\r\n\r\nPNGDATA`;
    const res = await request(app).post('/photo').set('Content-Type', `multipart/form-data; boundary=${boundary}`).send(truncated);
    expect(res.status).toBe(408);
    expect(res.headers['retry-after']).toBe(String(SITE_PHOTO_RETRY_AFTER_SECONDS));
  });

  it('garde le 400 pour un vrai refus (type non autorisé)', async () => {
    const res = await request(app).post('/photo').attach('file', Buffer.from('x'), { filename: 'a.txt', contentType: 'text/plain' });
    expect(res.status).toBe(400);
  });
});
