// Coverage for the compose/reply/send routes added on top of the read-only
// Gmail/Outlook connectors. Gmail's MailComposer-built RFC822 message is
// exercised for real (no network call of its own — nodemailer's
// mail-composer only builds a buffer) and only the final Gmail API POST is
// mocked, so the test also catches a regression in the MIME-building path
// itself, not just the HTTP call shape.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';

process.env.VITE_GOOGLE_CLIENT_ID ||= 'fake-client-id.apps.googleusercontent.com';
process.env.AZURE_CLIENT_ID ||= 'fake-azure-client-id';
process.env.AZURE_CLIENT_SECRET ||= 'fake-azure-client-secret';

let app: Express;
beforeAll(async () => {
  app = await getTestApp();
});

describe('Gmail send', () => {
  const originalFetch = global.fetch;
  afterEach(() => { global.fetch = originalFetch; });

  function seedGoogleConnection(tenantId: string, userId: string) {
    fakeSupabaseAdmin.seed('email_connections', [{
      id: `conn-google-send-${userId}`, tenant_id: tenantId, user_id: userId, provider: 'google', auth_type: 'oauth',
      refresh_token: 'refresh-abc', access_token: 'access-abc', external_account_email: 'me@gmail.test',
    }]);
  }

  it('builds a real RFC822 message and sends it via messages.send', async () => {
    const tenantId = makeTenant();
    const { userId, token } = makeUser(tenantId);
    seedGoogleConnection(tenantId, userId);

    let capturedRaw: string | null = null;
    global.fetch = vi.fn(async (url: any, opts: any) => {
      const u = String(url);
      if (u.includes('oauth2.googleapis.com/token')) {
        return { ok: true, json: async () => ({ access_token: 'access-xyz', expires_in: 3600 }) } as any;
      }
      if (u.endsWith('/messages/send')) {
        capturedRaw = JSON.parse(opts.body).raw;
        return { ok: true, json: async () => ({ id: 'sent-1', threadId: 'thread-1' }) } as any;
      }
      throw new Error('Unexpected fetch url: ' + u);
    }) as any;

    const res = await request(app).post('/api/gmail/send').set(authHeader(token)).send({
      to: 'destinataire@example.test', subject: 'Bonjour', text: 'Contenu du message',
    });
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(capturedRaw).toBeTruthy();

    const decoded = Buffer.from(capturedRaw as unknown as string, 'base64url').toString('utf8');
    expect(decoded).toContain('To: destinataire@example.test');
    expect(decoded).toContain('Subject: Bonjour');
    expect(decoded).toContain('Contenu du message');
  });

  it('threads a reply via threadId + In-Reply-To/References headers', async () => {
    const tenantId = makeTenant();
    const { userId, token } = makeUser(tenantId);
    seedGoogleConnection(tenantId, userId);

    let capturedBody: any = null;
    global.fetch = vi.fn(async (url: any, opts: any) => {
      const u = String(url);
      if (u.includes('oauth2.googleapis.com/token')) {
        return { ok: true, json: async () => ({ access_token: 'access-xyz', expires_in: 3600 }) } as any;
      }
      if (u.endsWith('/messages/send')) {
        capturedBody = JSON.parse(opts.body);
        return { ok: true, json: async () => ({ id: 'sent-2', threadId: 'thread-orig' }) } as any;
      }
      throw new Error('Unexpected fetch url: ' + u);
    }) as any;

    const res = await request(app).post('/api/gmail/send').set(authHeader(token)).send({
      to: 'destinataire@example.test', subject: 'Re: Bonjour', text: 'Réponse',
      threadId: 'thread-orig', inReplyTo: '<orig@gmail.com>', references: '<orig@gmail.com>',
    });
    expect(res.status).toBe(200);
    expect(capturedBody.threadId).toBe('thread-orig');
    const decoded = Buffer.from(capturedBody.raw, 'base64url').toString('utf8');
    expect(decoded).toContain('In-Reply-To: <orig@gmail.com>');
    expect(decoded).toContain('References: <orig@gmail.com>');
  });

  it('rejects a send with no recipient', async () => {
    const tenantId = makeTenant();
    const { userId, token } = makeUser(tenantId);
    seedGoogleConnection(tenantId, userId);
    const res = await request(app).post('/api/gmail/send').set(authHeader(token)).send({ subject: 'x', text: 'y' });
    expect(res.status).toBe(400);
  });
});

describe('Outlook send/reply', () => {
  const originalFetch = global.fetch;
  afterEach(() => { global.fetch = originalFetch; });

  function seedOutlookConnection(tenantId: string, userId: string) {
    fakeSupabaseAdmin.seed('email_connections', [{
      id: `conn-ms-send-${userId}`, tenant_id: tenantId, user_id: userId, provider: 'microsoft', auth_type: 'oauth',
      refresh_token: 'refresh-abc', access_token: 'access-abc', external_account_email: 'me@outlook.test',
    }]);
  }

  it('sends a new message via structured JSON to /me/sendMail', async () => {
    const tenantId = makeTenant();
    const { userId, token } = makeUser(tenantId);
    seedOutlookConnection(tenantId, userId);

    let capturedBody: any = null;
    global.fetch = vi.fn(async (url: any, opts: any) => {
      const u = String(url);
      if (u.includes('login.microsoftonline.com')) {
        return { ok: true, json: async () => ({ access_token: 'access-xyz', expires_in: 3600 }) } as any;
      }
      if (u.endsWith('/sendMail')) {
        capturedBody = JSON.parse(opts.body);
        return { ok: true, status: 202, json: async () => ({}) } as any;
      }
      throw new Error('Unexpected fetch url: ' + u);
    }) as any;

    const res = await request(app).post('/api/outlook/send').set(authHeader(token)).send({
      to: 'destinataire@example.test', subject: 'Bonjour', text: 'Contenu du message',
    });
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(capturedBody.saveToSentItems).toBe(true);
    expect(capturedBody.message.subject).toBe('Bonjour');
    expect(capturedBody.message.toRecipients[0].emailAddress.address).toBe('destinataire@example.test');
  });

  /** Graph simulé : createReply cite le message d'origine, puis le brouillon est complété et envoyé. */
  const stubReponse = (creation: string, body: unknown = { contentType: 'html', content: '<html><body>Message cité</body></html>' }) => {
    const vu: { patch: any; envoye: boolean } = { patch: null, envoye: false };
    global.fetch = vi.fn(async (url: any, opts: any) => {
      const u = String(url);
      const rep = (data: any, status = 200) => ({ ok: status < 300, status, json: async () => data }) as any;
      if (u.includes('login.microsoftonline.com')) return rep({ access_token: 'access-xyz', expires_in: 3600 });
      if (u.endsWith(`/messages/msg123/${creation}`)) return rep({ id: 'rep-1', body });
      if (u.endsWith('/messages/rep-1?$select=body')) return rep({ error: { message: 'illisible' } }, 500);
      if (u.endsWith('/messages/rep-1') && opts?.method === 'PATCH') { vu.patch = JSON.parse(opts.body); return rep({ id: 'rep-1' }); }
      if (u.endsWith('/messages/rep-1/send')) { vu.envoye = true; return rep({}, 202); }
      throw new Error('Unexpected fetch url: ' + u);
    }) as any;
    return vu;
  };

  it("répond en HTML enrichi au-dessus du message d'origine cité", async () => {
    const tenantId = makeTenant();
    const { userId, token } = makeUser(tenantId);
    seedOutlookConnection(tenantId, userId);
    const vu = stubReponse('createReply');

    const res = await request(app).post('/api/outlook/messages/msg123/reply').set(authHeader(token)).send({ comment: '**Merci** pour votre message.' });
    expect(res.status).toBe(200);
    expect(vu.envoye).toBe(true);
    expect(vu.patch.body.contentType).toBe('HTML');
    expect(vu.patch.body.content).toMatch(/<body><div class="mail-corps".*<strong>Merci<\/strong> pour votre message\..*Message cité<\/body>/);
  });

  it('uses replyAll when requested', async () => {
    const tenantId = makeTenant();
    const { userId, token } = makeUser(tenantId);
    seedOutlookConnection(tenantId, userId);
    const vu = stubReponse('createReplyAll');

    const res = await request(app).post('/api/outlook/messages/msg123/reply').set(authHeader(token)).send({ comment: 'x', replyAll: 'true' });
    expect(res.status).toBe(200);
    expect(vu.envoye).toBe(true);
  });

  it("n'envoie rien si le message d'origine cité est illisible", async () => {
    const tenantId = makeTenant();
    const { userId, token } = makeUser(tenantId);
    seedOutlookConnection(tenantId, userId);
    const vu = stubReponse('createReply', null);

    const res = await request(app).post('/api/outlook/messages/msg123/reply').set(authHeader(token)).send({ comment: 'x' });
    expect(res.status).toBe(500);
    expect(vu.patch).toBeNull();
    expect(vu.envoye).toBe(false);
  });
});
