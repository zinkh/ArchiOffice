// Groupes WhatsApp (passerelle Evolution API) : jeton du cabinet, rattachement groupe-affaire,
// archivage des messages et des fichiers, doublons. Passe par les vraies routes sur le faux Supabase.
import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';
import { parseEvolutionEvent } from '../server/whatsappIngest';

let app: Express;
beforeAll(async () => { app = await getTestApp(); });

const JID = '120363012345678901@g.us';
let seq = 0;

function event(over: { id?: string; jid?: string; message?: any; fromMe?: boolean; ts?: number } = {}) {
  return {
    event: 'messages.upsert', instance: 'cabinet',
    data: {
      key: { remoteJid: over.jid ?? JID, fromMe: over.fromMe ?? false, id: over.id ?? `MSG${++seq}`, participant: '33612345678@s.whatsapp.net' },
      pushName: 'Paul Entreprise', messageTimestamp: over.ts ?? 1_800_000_000,
      message: over.message ?? { conversation: 'Bonjour à tous' },
    },
  };
}

async function setup() {
  const tenantId = makeTenant();
  const admin = makeUser(tenantId, 'admin');
  const projectId = `wa-${++seq}`;
  fakeSupabaseAdmin.seed('projects', [{ id: projectId, tenant_id: tenantId, name: 'GOGI', project_code: '2607' }]);
  const conn = await request(app).post('/api/whatsapp/connection').set(authHeader(admin.token)).send({ accept_risk: true });
  const token = String(conn.body.webhook_url).split('/').pop()!;
  await request(app).post('/api/whatsapp/groups').set(authHeader(admin.token)).send({ group_jid: JID, project_id: projectId, label: 'GOGI chantier' });
  const messages = () => fakeSupabaseAdmin.getTable('whatsapp_messages').filter((m: any) => m.tenant_id === tenantId);
  const send = (body: any, t = token) => request(app).post(`/api/whatsapp/webhook/${t}`).send(body);
  return { tenantId, admin, projectId, token, messages, send, conn };
}

describe('lecture d\'un événement Evolution', () => {
  it('garde les messages de groupe et ignore le reste', () => {
    expect(parseEvolutionEvent(event())).toMatchObject({ groupJid: JID, text: 'Bonjour à tous', hasMedia: false, authorName: 'Paul Entreprise', authorPhone: '33612345678', sentAt: '2027-01-15T08:00:00.000Z' });
    expect(parseEvolutionEvent(event({ jid: '33612345678@s.whatsapp.net' }))).toBeNull();
    expect(parseEvolutionEvent({ ...event(), event: 'connection.update' })).toBeNull();
    expect(parseEvolutionEvent({ ...event(), event: 'MESSAGES_UPSERT' })).not.toBeNull();
  });

  it('reconnaît un fichier avec ou sans légende', () => {
    const doc = parseEvolutionEvent(event({ message: { documentMessage: { fileName: 'plan.pdf', mimetype: 'application/pdf', caption: 'Plan révisé' }, base64: 'QUJD' } }));
    expect(doc).toMatchObject({ hasMedia: true, fileName: 'plan.pdf', mimetype: 'application/pdf', text: 'Plan révisé', base64: 'QUJD' });
    const wrapped = parseEvolutionEvent(event({ message: { documentWithCaptionMessage: { message: { documentMessage: { fileName: 'cr.pdf', mimetype: 'application/pdf' } } } } }));
    expect(wrapped).toMatchObject({ hasMedia: true, fileName: 'cr.pdf' });
  });
});

describe('connexion du cabinet', () => {
  it('exige la confirmation du risque, puis rend le jeton une seule fois', async () => {
    const tenantId = makeTenant();
    const admin = makeUser(tenantId, 'admin');
    const refused = await request(app).post('/api/whatsapp/connection').set(authHeader(admin.token)).send({});
    expect(refused.status).toBe(400);
    expect(refused.body.code).toBe('RISK_NOT_ACCEPTED');
    const ok = await request(app).post('/api/whatsapp/connection').set(authHeader(admin.token)).send({ accept_risk: true });
    expect(ok.status).toBe(201);
    expect(ok.body.webhook_url).toMatch(/\/api\/whatsapp\/webhook\/[0-9a-f]{48}$/);
    const stored = fakeSupabaseAdmin.getTable('whatsapp_connections').find((c: any) => c.tenant_id === tenantId)!;
    expect(JSON.stringify(stored)).not.toContain(String(ok.body.webhook_url).split('/').pop());
    expect((await request(app).get('/api/whatsapp/connection').set(authHeader(admin.token))).body).toMatchObject({ connected: true });
  });

  it('réserve la création aux administrateurs', async () => {
    const member = makeUser(makeTenant(), 'user');
    expect((await request(app).post('/api/whatsapp/connection').set(authHeader(member.token)).send({ accept_risk: true })).status).toBe(403);
  });

  it('renouveler le jeton invalide l\'ancien', async () => {
    const { admin, token, messages, send } = await setup();
    const renewed = await request(app).post('/api/whatsapp/connection').set(authHeader(admin.token)).send({ accept_risk: true });
    expect(renewed.status).toBe(200);
    await send(event(), token);
    expect(messages()).toHaveLength(0);
    await send(event(), String(renewed.body.webhook_url).split('/').pop()!);
    expect(messages()).toHaveLength(1);
  });
});

describe('rattachement d\'un groupe à une affaire', () => {
  it('refuse un identifiant invalide, une affaire étrangère et un groupe déjà rattaché', async () => {
    const { admin, projectId } = await setup();
    const post = (b: any) => request(app).post('/api/whatsapp/groups').set(authHeader(admin.token)).send(b);
    expect((await post({ group_jid: 'pas-un-groupe', project_id: projectId })).status).toBe(400);
    const stranger = makeTenant();
    fakeSupabaseAdmin.seed('projects', [{ id: 'etranger', tenant_id: stranger, name: 'Autre' }]);
    expect((await post({ group_jid: '120363000000000002@g.us', project_id: 'etranger' })).status).toBe(400);
    expect((await post({ group_jid: JID, project_id: projectId })).status).toBe(409);
  });
});

describe('réception des messages', () => {
  it('archive un texte, rattaché à l\'affaire du groupe', async () => {
    const { projectId, messages, send, tenantId } = await setup();
    const res = await send(event({ id: 'A1' }));
    expect(res.status).toBe(200);
    expect(messages()).toHaveLength(1);
    expect(messages()[0]).toMatchObject({ project_id: projectId, tenant_id: tenantId, body: 'Bonjour à tous', author_name: 'Paul Entreprise', media_status: 'none' });
  });

  it('ne rejoue pas un message livré deux fois', async () => {
    const { messages, send } = await setup();
    await send(event({ id: 'DUP' }));
    await send(event({ id: 'DUP' }));
    expect(messages()).toHaveLength(1);
  });

  it('ignore un groupe non rattaché, un groupe désactivé et un jeton inconnu', async () => {
    const { messages, send, admin, tenantId } = await setup();
    await send(event({ jid: '120363999999999999@g.us' }));
    await send(event(), 'jeton-inconnu');
    expect(messages()).toHaveLength(0);
    const group = fakeSupabaseAdmin.getTable('whatsapp_groups').find((g: any) => g.group_jid === JID && g.tenant_id === tenantId)!;
    expect((await request(app).patch(`/api/whatsapp/groups/${group.id}`).set(authHeader(admin.token)).send({ enabled: false })).status).toBe(200);
    await send(event());
    expect(messages()).toHaveLength(0);
  });

  it('dépose un fichier dans les Documents de l\'affaire, avec l\'auteur et le message d\'origine', async () => {
    const { projectId, messages, send, tenantId } = await setup();
    const base64 = Buffer.from('%PDF-1.4 plan de ventilation').toString('base64');
    await send(event({ id: 'F1', message: { documentMessage: { fileName: 'Ventilation.pdf', mimetype: 'application/pdf', caption: 'Voici le plan révisé' }, base64 } }));
    const msg = messages()[0];
    expect(msg).toMatchObject({ media_status: 'stored', file_name: 'Ventilation.pdf', body: 'Voici le plan révisé' });
    const doc = fakeSupabaseAdmin.getTable('documents').find((d: any) => d.id === msg.document_id)!;
    expect(doc).toMatchObject({ tenant_id: tenantId, project_id: projectId, name: 'Ventilation.pdf', uploaded_by: 'Paul Entreprise (WhatsApp)', description: 'Voici le plan révisé', mime_type: 'application/pdf' });
  });

  it('note l\'échec quand le fichier n\'est pas transmis, sans perdre le message', async () => {
    const { messages, send } = await setup();
    await send(event({ id: 'F2', message: { documentMessage: { fileName: 'a.pdf', mimetype: 'application/pdf' } } }));
    expect(messages()[0]).toMatchObject({ media_status: 'failed', file_name: 'a.pdf' });
  });

  it('refuse un type de fichier dangereux', async () => {
    const { messages, send } = await setup();
    await send(event({ id: 'F3', message: { documentMessage: { fileName: 'virus.exe', mimetype: 'application/octet-stream' }, base64: Buffer.from('MZ').toString('base64') } }));
    expect(messages()[0]).toMatchObject({ media_status: 'skipped' });
  });
});

describe('fil d\'une affaire', () => {
  it('liste les messages du cabinet seulement', async () => {
    const a = await setup();
    const b = await setup();
    await a.send(event({ id: 'L1' }));
    await b.send(event({ id: 'L2' }));
    const res = await request(app).get(`/api/projects/${a.projectId}/whatsapp-messages`).set(authHeader(a.admin.token));
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0].body).toBe('Bonjour à tous');
    const crossed = await request(app).get(`/api/projects/${b.projectId}/whatsapp-messages`).set(authHeader(a.admin.token));
    expect(crossed.body).toHaveLength(0);
  });
});
