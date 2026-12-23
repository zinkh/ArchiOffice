// Brouillons enregistrés depuis la fenêtre de rédaction (bouton « Enregistrer le
// brouillon ») : pièces jointes et fil de la réponse conservés, remplacement de la
// version précédente au lieu d'un second brouillon, suppression une fois envoyé.
// Seuls les appels aux API Gmail et Graph sont simulés : le message brut est
// réellement composé (nodemailer), comme dans tests/mailSend.test.ts.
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

const originalFetch = global.fetch;
afterEach(() => { global.fetch = originalFetch; });

const json = (body: any, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body }) as any;
/** Corps posé par createReply : le message d'origine, déjà cité. */
const CITATION = { contentType: 'html', content: '<html><body><div>Message cité</div></body></html>' };
const pdf = { filename: 'plan.pdf', content: Buffer.from('%PDF-1.4 plan').toString('base64'), encoding: 'base64', contentType: 'application/pdf' };

function seedGoogle(tenantId: string, userId: string): string {
  const id = `conn-google-draft-${userId}`;
  fakeSupabaseAdmin.seed('email_connections', [{
    id, tenant_id: tenantId, user_id: userId, provider: 'google', auth_type: 'oauth',
    refresh_token: 'refresh-abc', access_token: 'access-abc', external_account_email: 'me@gmail.test',
  }]);
  return id;
}

function seedOutlook(tenantId: string, userId: string): string {
  const id = `conn-ms-draft-${userId}`;
  fakeSupabaseAdmin.seed('email_connections', [{
    id, tenant_id: tenantId, user_id: userId, provider: 'microsoft', auth_type: 'oauth',
    refresh_token: 'refresh-abc', access_token: 'access-abc', external_account_email: 'me@outlook.test',
  }]);
  return id;
}

describe('Brouillon Gmail depuis la fenêtre de rédaction', () => {
  it('enregistre pièces jointes et fil de la réponse', async () => {
    const tenantId = makeTenant();
    const { userId, token } = makeUser(tenantId);
    const accountId = seedGoogle(tenantId, userId);

    let captured: any = null;
    global.fetch = vi.fn(async (url: any, opts: any) => {
      const u = String(url);
      if (u.includes('oauth2.googleapis.com/token')) return json({ access_token: 'access-xyz', expires_in: 3600 });
      if (u.endsWith('/users/me/drafts') && opts?.method === 'POST') {
        captured = JSON.parse(opts.body);
        return json({ id: 'draft-1', message: { id: 'msg-1' } });
      }
      throw new Error('Unexpected fetch url: ' + u);
    }) as any;

    const res = await request(app).post('/api/mail/drafts').set(authHeader(token)).send({
      to: 'urbanisme@example.test', subject: 'Re: Rendez-vous ABF', text: 'Bonjour Madame,',
      account_id: accountId, attachments: [pdf], in_reply_to: '<orig@example.test>', thread_id: 'thread-42',
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ success: true, id: 'draft-1', account_id: accountId });
    expect(captured.message.threadId).toBe('thread-42');
    const raw = Buffer.from(captured.message.raw, 'base64url').toString('utf8');
    expect(raw).toContain('In-Reply-To: <orig@example.test>');
    expect(raw).toContain('References: <orig@example.test>');
    expect(raw).toContain('filename=plan.pdf');
    expect(raw).toContain(pdf.content);
  });

  it('remplace la version précédente (désignée par son message) au lieu de créer un second brouillon', async () => {
    const tenantId = makeTenant();
    const { userId, token } = makeUser(tenantId);
    const accountId = seedGoogle(tenantId, userId);

    let put: { url: string; body: any } | null = null;
    let created = false;
    global.fetch = vi.fn(async (url: any, opts: any) => {
      const u = String(url);
      if (u.includes('oauth2.googleapis.com/token')) return json({ access_token: 'access-xyz', expires_in: 3600 });
      // L'identifiant du message n'est pas celui du brouillon : la recherche directe échoue.
      if (u.includes('/users/me/drafts/msg-9?')) return json({ error: { message: 'Not found' } }, 404);
      if (u.includes('/users/me/drafts?') && (!opts || !opts.method)) {
        return json({ drafts: [{ id: 'draft-other', message: { id: 'msg-1' } }, { id: 'draft-9', message: { id: 'msg-9', threadId: 'thread-9' } }] });
      }
      if (u.includes('/users/me/drafts/draft-9?')) {
        return json({ id: 'draft-9', message: { id: 'msg-9', threadId: 'thread-9', payload: { headers: [{ name: 'In-Reply-To', value: '<old@example.test>' }] } } });
      }
      if (u.endsWith('/users/me/drafts/draft-9') && opts?.method === 'PUT') {
        put = { url: u, body: JSON.parse(opts.body) };
        return json({ id: 'draft-9' });
      }
      if (u.endsWith('/users/me/drafts') && opts?.method === 'POST') { created = true; return json({ id: 'nouveau' }); }
      throw new Error('Unexpected fetch url: ' + u);
    }) as any;

    const res = await request(app).post('/api/mail/drafts').set(authHeader(token)).send({
      to: 'a@example.test', subject: 'Re: Objet', text: 'Version 2', account_id: accountId, replaces_id: 'msg-9',
    });
    expect(res.status).toBe(200);
    expect(res.body.id).toBe('draft-9');
    expect(created).toBe(false);
    expect(put!.body.message.threadId).toBe('thread-9');
    const raw = Buffer.from(put!.body.message.raw, 'base64url').toString('utf8');
    expect(raw).toContain('In-Reply-To: <old@example.test>');
    expect(raw).toContain('Version 2');
  });

  it('supprime le brouillon une fois le message envoyé', async () => {
    const tenantId = makeTenant();
    const { userId, token } = makeUser(tenantId);
    const accountId = seedGoogle(tenantId, userId);

    let deleted: string | null = null;
    global.fetch = vi.fn(async (url: any, opts: any) => {
      const u = String(url);
      if (u.includes('oauth2.googleapis.com/token')) return json({ access_token: 'access-xyz', expires_in: 3600 });
      if (u.includes('/users/me/drafts/draft-5?')) return json({ id: 'draft-5', message: { id: 'msg-5' } });
      if (u.endsWith('/users/me/drafts/draft-5') && opts?.method === 'DELETE') { deleted = u; return json({}, 204); }
      throw new Error('Unexpected fetch url: ' + u);
    }) as any;

    const res = await request(app).delete(`/api/mail/drafts/draft-5?account_id=${accountId}`).set(authHeader(token));
    expect(res.status).toBe(200);
    expect(deleted).toBeTruthy();
  });

  it('refuse une pièce jointe qui ne serait pas du base64', async () => {
    const tenantId = makeTenant();
    const { userId, token } = makeUser(tenantId);
    const accountId = seedGoogle(tenantId, userId);
    global.fetch = vi.fn(async () => { throw new Error('aucun appel attendu'); }) as any;

    const res = await request(app).post('/api/mail/drafts').set(authHeader(token)).send({
      to: 'a@example.test', subject: 'Objet', text: 'x', account_id: accountId,
      attachments: [{ filename: 'x', path: '/etc/passwd' }],
    });
    expect(res.status).toBe(400);
  });
});

describe('Brouillon Outlook depuis la fenêtre de rédaction', () => {
  it('crée la réponse dans la conversation puis y joint les pièces', async () => {
    const tenantId = makeTenant();
    const { userId, token } = makeUser(tenantId);
    const accountId = seedOutlook(tenantId, userId);

    const calls: string[] = [];
    let attachment: any = null;
    let headerPatch: any = null;
    global.fetch = vi.fn(async (url: any, opts: any) => {
      const u = String(url);
      if (u.includes('login.microsoftonline.com')) return json({ access_token: 'access-xyz', expires_in: 3600 });
      calls.push(`${opts?.method || 'GET'} ${u}`);
      if (u.endsWith('/me/messages/orig-1/createReply')) return json({ id: 'draft-ms', body: CITATION });
      if (u.endsWith('/me/messages/draft-ms') && opts?.method === 'PATCH') { headerPatch = JSON.parse(opts.body); return json({ id: 'draft-ms' }); }
      if (u.endsWith('/me/messages/draft-ms/attachments')) { attachment = JSON.parse(opts.body); return json({ id: 'att-1' }, 201); }
      throw new Error('Unexpected fetch url: ' + u);
    }) as any;

    const res = await request(app).post('/api/mail/drafts').set(authHeader(token)).send({
      to: 'a@example.test; b@example.test', subject: 'Re: Objet modifié', text: 'Réponse', account_id: accountId,
      reply_to_message_id: 'orig-1', attachments: [pdf],
    });
    expect(res.status).toBe(200);
    expect(res.body.id).toBe('draft-ms');
    // Destinataires et objet de la fenêtre appliqués, réponse posée au-dessus de la citation d'origine.
    expect(headerPatch.toRecipients.map((r: any) => r.emailAddress.address)).toEqual(['a@example.test', 'b@example.test']);
    expect(headerPatch.ccRecipients).toEqual([]);
    expect(headerPatch.subject).toBe('Re: Objet modifié');
    expect(headerPatch.body.contentType).toBe('HTML');
    expect(headerPatch.body.content).toMatch(/<body><div class="mail-corps".*Réponse.*<div>Message cité<\/div>/);
    expect(attachment.name).toBe('plan.pdf');
    expect(attachment.contentBytes).toBe(pdf.content);
  });

  it("ne supprime jamais un message qui n'est pas un brouillon", async () => {
    const tenantId = makeTenant();
    const { userId, token } = makeUser(tenantId);
    const accountId = seedOutlook(tenantId, userId);

    let deleted = false;
    global.fetch = vi.fn(async (url: any, opts: any) => {
      const u = String(url);
      if (u.includes('login.microsoftonline.com')) return json({ access_token: 'access-xyz', expires_in: 3600 });
      if (u.includes('/me/messages/recu-1?$select=isDraft')) return json({ isDraft: false });
      if (opts?.method === 'DELETE') { deleted = true; return json({}, 204); }
      throw new Error('Unexpected fetch url: ' + u);
    }) as any;

    const res = await request(app).delete(`/api/mail/drafts/recu-1?account_id=${accountId}`).set(authHeader(token));
    expect(res.status).toBe(400);
    expect(deleted).toBe(false);
  });

  it('applique destinataires et objet modifiés à une réponse native', async () => {
    const tenantId = makeTenant();
    const { userId, token } = makeUser(tenantId);
    seedOutlook(tenantId, userId);

    let patch: any = null;
    let sent = false;
    global.fetch = vi.fn(async (url: any, opts: any) => {
      const u = String(url);
      if (u.includes('login.microsoftonline.com')) return json({ access_token: 'access-xyz', expires_in: 3600 });
      if (u.endsWith('/me/messages/orig-2/createReply')) return json({ id: 'rep-2', body: CITATION });
      if (u.endsWith('/me/messages/rep-2') && opts?.method === 'PATCH') { patch = JSON.parse(opts.body); return json({ id: 'rep-2' }); }
      if (u.endsWith('/me/messages/rep-2/send')) { sent = true; return json({}, 202); }
      throw new Error('Unexpected fetch url: ' + u);
    }) as any;

    const res = await request(app).post('/api/outlook/messages/orig-2/reply').set(authHeader(token)).send({
      comment: 'Bonjour', to: 'a@example.test, b@example.test', subject: 'Re: Nouvel objet',
    });
    expect(res.status).toBe(200);
    expect(sent).toBe(true);
    expect(patch.subject).toBe('Re: Nouvel objet');
    expect(patch.toRecipients.map((r: any) => r.emailAddress.address)).toEqual(['a@example.test', 'b@example.test']);
  });
  it("remplace un brouillon de réponse sans effacer la citation du message d'origine", async () => {
    const tenantId = makeTenant();
    const { userId, token } = makeUser(tenantId);
    const accountId = seedOutlook(tenantId, userId);

    const patches: Array<{ id: string; body: any }> = [];
    let deletedOld = false;
    global.fetch = vi.fn(async (url: any, opts: any) => {
      const u = String(url);
      if (u.includes('login.microsoftonline.com')) return json({ access_token: 'access-xyz', expires_in: 3600 });
      if (u.includes('/me/messages/old-draft?$select=isDraft')) return json({ isDraft: true });
      if (u.endsWith('/me/messages/orig-3/createReply')) return json({ id: 'new-draft', body: CITATION });
      if (opts?.method === 'PATCH') { patches.push({ id: u.split('/').pop()!, body: JSON.parse(opts.body) }); return json({ id: 'new-draft' }); }
      if (u.endsWith('/me/messages/old-draft') && opts?.method === 'DELETE') { deletedOld = true; return json({}, 204); }
      throw new Error('Unexpected fetch url: ' + u);
    }) as any;

    const res = await request(app).post('/api/mail/drafts').set(authHeader(token)).send({
      to: 'a@example.test', subject: 'Re: Objet', text: 'Deuxième version', account_id: accountId,
      reply_to_message_id: 'orig-3', replaces_id: 'old-draft',
    });
    expect(res.status).toBe(200);
    expect(res.body.id).toBe('new-draft');
    expect(deletedOld).toBe(true);
    // La citation posée par createReply reste en place sous la nouvelle version.
    expect(patches).toHaveLength(1);
    expect(patches[0].id).toBe('new-draft');
    expect(patches[0].body.body.content).toMatch(/Deuxième version.*<div>Message cité<\/div>/);
  });

  it('retire les copies quand le Cc est vidé dans la fenêtre « Répondre »', async () => {
    const tenantId = makeTenant();
    const { userId, token } = makeUser(tenantId);
    seedOutlook(tenantId, userId);

    let patch: any = null;
    global.fetch = vi.fn(async (url: any, opts: any) => {
      const u = String(url);
      if (u.includes('login.microsoftonline.com')) return json({ access_token: 'access-xyz', expires_in: 3600 });
      if (u.endsWith('/me/messages/orig-4/createReplyAll')) return json({ id: 'rep-4', body: CITATION });
      if (u.endsWith('/me/messages/rep-4') && opts?.method === 'PATCH') { patch = JSON.parse(opts.body); return json({ id: 'rep-4' }); }
      if (u.endsWith('/me/messages/rep-4/send')) return json({}, 202);
      throw new Error('Unexpected fetch url: ' + u);
    }) as any;

    const res = await request(app).post('/api/outlook/messages/orig-4/reply').set(authHeader(token)).send({
      comment: 'Bonjour', replyAll: true, to: 'a@example.test', cc: '', subject: 'Re: Objet',
    });
    expect(res.status).toBe(200);
    expect(patch.ccRecipients).toEqual([]);
  });
});

describe('Brouillons en HTML enrichi', () => {
  it('Gmail : le brouillon porte une version HTML et une version texte', async () => {
    const tenantId = makeTenant();
    const { userId, token } = makeUser(tenantId);
    const accountId = seedGoogle(tenantId, userId);
    let raw = '';
    global.fetch = vi.fn(async (url: any, opts: any) => {
      const u = String(url);
      if (u.includes('oauth2.googleapis.com/token')) return json({ access_token: 'access-xyz', expires_in: 3600 });
      if (u.includes('/users/me/drafts')) { raw = Buffer.from(JSON.parse(opts.body).message.raw, 'base64url').toString('utf8'); return json({ id: 'd' }); }
      throw new Error('Unexpected fetch url: ' + u);
    }) as any;
    const envoi = { to: 'a@example.test', subject: 'Objet', text: '**Urgent**\n- Plan', account_id: accountId };
    for (const res of [
      await request(app).post('/api/mail/drafts').set(authHeader(token)).send(envoi),
      await request(app).put('/api/mail/drafts/d').set(authHeader(token)).send(envoi),
    ]) {
      expect(res.status).toBe(200);
      expect(raw).toContain('multipart/alternative');
      expect(raw).toContain('text/plain');
      expect(raw).toContain('<strong>Urgent</strong>');
    }
  });

  it('Outlook : le brouillon neuf est créé en HTML', async () => {
    const tenantId = makeTenant();
    const { userId, token } = makeUser(tenantId);
    const accountId = seedOutlook(tenantId, userId);
    let cree: any = null;
    global.fetch = vi.fn(async (url: any, opts: any) => {
      const u = String(url);
      if (u.includes('login.microsoftonline.com')) return json({ access_token: 'access-xyz', expires_in: 3600 });
      if (u.endsWith('/me/messages') && opts?.method === 'POST') { cree = JSON.parse(opts.body); return json({ id: 'n' }, 201); }
      throw new Error('Unexpected fetch url: ' + u);
    }) as any;
    const res = await request(app).post('/api/mail/drafts').set(authHeader(token)).send({
      to: 'a@example.test', subject: 'Objet', html: '<p>Bonjour <strong>Paul</strong></p>', account_id: accountId,
    });
    expect(res.status).toBe(200);
    expect(cree.body).toEqual({ contentType: 'HTML', content: '<p>Bonjour <strong>Paul</strong></p>' });
  });
});
