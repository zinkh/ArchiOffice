// Envoi réel d'une diffusion de document : contenu du message et route POST /api/documents/:id/diffusions { send }.
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';

const sent: any[] = [];
let prepared: any = { kind: 'attachment', filename: 'Plan.pdf', content: Buffer.from('pdf'), contentType: 'application/pdf' };
let failSend = false;

vi.mock('../server/documentDiffusionMail', async (importOriginal) => {
  const actual: any = await importOriginal();
  return {
    ...actual,
    prepareDiffusionFile: vi.fn(async () => prepared),
    sendDiffusionMail: vi.fn(async (_db: any, args: any) => {
      if (failSend) throw new Error('SMTP indisponible');
      sent.push(args);
      return { via: 'smtp' };
    }),
  };
});

import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';
import { diffusionMailContent, DIFFUSION_ATTACHMENT_MAX_BYTES } from '../server/documentDiffusionMail';

let app: Express;
beforeAll(async () => { app = await getTestApp(); });
beforeEach(() => { sent.length = 0; failSend = false; prepared = { kind: 'attachment', filename: 'Plan.pdf', content: Buffer.from('pdf'), contentType: 'application/pdf' }; });

function setup() {
  const tenantId = makeTenant();
  const { token } = makeUser(tenantId, 'pm');
  const docId = `doc-${tenantId}`;
  fakeSupabaseAdmin.seed('documents', [{ id: docId, tenant_id: tenantId, name: 'Plan RDC.pdf', file_url: 'x', mime_type: 'application/pdf', size_bytes: 1000, indice: 'B', resource_type: 'projects' }]);
  const post = (body: object) => request(app).post(`/api/documents/${docId}/diffusions`).set(authHeader(token)).send(body);
  return { post };
}

describe('Contenu du message de diffusion', () => {
  it('mentionne la pièce jointe, ou donne le lien et sa durée', () => {
    const attached = diffusionMailContent({ recipient: 'Mme Durand', documentName: 'Plan.pdf', indice: 'B', agencyName: 'AAZS', senderName: 'K. S.', file: { kind: 'attachment', filename: 'Plan.pdf', content: Buffer.from(''), contentType: 'x' } });
    expect(attached.subject).toBe('Diffusion : Plan.pdf (indice B)');
    expect(attached.text).toContain('ci-joint');
    const link = diffusionMailContent({ recipient: 'M. Roy', documentName: 'Maquette.pdf', file: { kind: 'link', url: 'https://x.test/f?a=1&b=2', validDays: 7 } });
    expect(link.text).toContain('https://x.test/f?a=1&b=2');
    expect(link.text).toContain('valable 7 jours');
    expect(link.html).toContain('<a href="https://x.test/f?a=1&amp;b=2">');
  });
  it('plafonne la pièce jointe à 10 Mo', () => { expect(DIFFUSION_ATTACHMENT_MAX_BYTES).toBe(10 * 1024 * 1024); });
});

describe('POST /api/documents/:id/diffusions avec envoi', () => {
  it('n\'envoie rien sans `send`', async () => {
    const { post } = setup();
    const res = await post({ contact_name: 'Mme Durand', contact_email: 'durand@example.test' });
    expect(res.status).toBe(201);
    expect(res.body.email).toBeUndefined();
    expect(sent).toHaveLength(0);
  });

  it('envoie le message avec la pièce jointe', async () => {
    const { post } = setup();
    const res = await post({ contact_name: 'Mme Durand', contact_email: 'durand@example.test', send: true });
    expect(res.status).toBe(201);
    expect(res.body.email).toMatchObject({ sent: true, mode: 'attachment', via: 'smtp' });
    expect(sent[0]).toMatchObject({ to: 'durand@example.test' });
    expect(sent[0].subject).toContain('Plan RDC.pdf');
  });

  it('envoie un lien pour un gros fichier', async () => {
    prepared = { kind: 'link', url: 'https://x.test/lien', validDays: 7 };
    const { post } = setup();
    const res = await post({ contact_name: 'M. Roy', contact_email: 'roy@example.test', send: true });
    expect(res.body.email).toMatchObject({ sent: true, mode: 'link' });
    expect(sent[0].text).toContain('https://x.test/lien');
  });

  it('garde la diffusion même si l\'envoi échoue, et refuse une adresse invalide', async () => {
    const { post } = setup();
    failSend = true;
    const failed = await post({ contact_name: 'Mme Durand', contact_email: 'durand@example.test', send: true });
    expect(failed.status).toBe(201);
    expect(failed.body.email).toMatchObject({ sent: false, error: 'SMTP indisponible' });
    const noMail = await post({ contact_name: 'Sans adresse', contact_email: null, send: true });
    expect(noMail.status).toBe(201);
    expect(noMail.body.email.sent).toBe(false);
    expect(fakeSupabaseAdmin.getTable('document_diffusions').filter((d: any) => d.contact_name === 'Sans adresse')).toHaveLength(1);
  });
});
