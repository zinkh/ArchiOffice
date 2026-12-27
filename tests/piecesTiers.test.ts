// Pièces administratives des entreprises : routes du cabinet, portail public par
// jeton, relances et alertes. nodemailer est remplacé pour capter les messages.
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';

const sendMail = vi.fn();
vi.mock('nodemailer', async (importOriginal) => {
  const actual: any = await importOriginal();
  const createTransport = () => ({ sendMail });
  return { ...actual, createTransport, default: { ...actual.default, createTransport } };
});

import {
  getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader, connectExternalStorage,
} from './testServer';
import { memoryDrive } from '../server/externalStorage/memoryProvider';
import { executerCycleTiers } from '../server/tiers/service';
import { faussePdf } from './fixtures/zipBuilder';

process.env.DEPOT_WRITE_LIMIT = '100000';
process.env.DEPOT_READ_LIMIT = '100000';

let app: Express;
beforeAll(async () => { app = await getTestApp(); });
beforeEach(() => {
  memoryDrive.reset();
  sendMail.mockReset();
  sendMail.mockResolvedValue({ messageId: 'm1' });
  // Le cycle parcourt tous les cabinets : chaque test part d'un registre vide.
  for (const table of ['tiers_suivis', 'tiers_documents']) fakeSupabaseAdmin.getTable(table).length = 0;
});

let seq = 0;
const uid = (p: string) => `${p}-${Date.now()}-${++seq}`;
const JOUR = 86_400_000;

function cabinet() {
  const tenantId = makeTenant({ plan: 'pro' });
  const { token } = makeUser(tenantId, 'admin');
  connectExternalStorage(tenantId);
  fakeSupabaseAdmin.seed('settings', [{
    tenant_id: tenantId, agency_name: 'AAZS', email: 'contact@aazs.test',
    smtp_host: 'smtp.test', smtp_port: '587', smtp_user: 'u', smtp_pass: 'p',
  }]);
  const contactId = uid('contact');
  fakeSupabaseAdmin.seed('contacts', [{ id: contactId, tenant_id: tenantId, company_name: 'SARL Dupont', email: 'dupont@example.test' }]);
  return { tenantId, token, contactId };
}
type Cabinet = ReturnType<typeof cabinet>;

const lire = async (c: Cabinet) => (await request(app).get('/api/pieces-tiers').set(authHeader(c.token))).body;

async function suivre(c: Cabinet): Promise<string> {
  const res = await request(app).post('/api/pieces-tiers').set(authHeader(c.token)).send({ contact_id: c.contactId, role: 'entreprise' });
  expect(res.status).toBe(201);
  return (await lire(c)).societes[0].id;
}

const demander = (c: Cabinet, id: string, mode: string) =>
  request(app).post(`/api/pieces-tiers/societes/${id}/demande`).set(authHeader(c.token)).send({ mode });

const jetonDe = (url: string) => url.split('/pieces/')[1];

describe('registre du cabinet', () => {
  it('suit une société une seule fois, avec ses pièces à fournir', async () => {
    const c = cabinet();
    await suivre(c);
    const etat = await lire(c);
    expect(etat.societes[0]).toMatchObject({ nom: 'SARL Dupont', email: 'dupont@example.test', statut: 'non_conforme' });
    expect(etat.societes[0].pieces.map((p: any) => p.type)).toContain('urssaf');
    const encore = await request(app).post('/api/pieces-tiers').set(authHeader(c.token)).send({ contact_id: c.contactId, role: 'entreprise' });
    expect(encore.status).toBe(409);
  });

  it('refuse le contact ou la fiche d’un autre cabinet', async () => {
    const c = cabinet(); const autre = cabinet();
    const id = await suivre(c);
    const contact = await request(app).post('/api/pieces-tiers').set(authHeader(autre.token)).send({ contact_id: c.contactId, role: 'entreprise' });
    expect(contact.status).toBe(400);
    expect((await demander(autre, id, 'lien')).status).toBe(404);
    expect((await lire(autre)).societes).toEqual([]);
  });

  it('reprend les intervenants d’une affaire', async () => {
    const c = cabinet();
    const projectId = uid('proj');
    fakeSupabaseAdmin.seed('projects', [{ id: projectId, tenant_id: c.tenantId, name: 'Villa' }]);
    fakeSupabaseAdmin.seed('project_lots', [{ id: uid('lot'), tenant_id: c.tenantId, project_id: projectId, contact_id: c.contactId }]);
    fakeSupabaseAdmin.seed('marche_sous_traitants', [{ id: uid('st'), tenant_id: c.tenantId, project_id: projectId, nom: 'Inconnu SAS' }]);
    const res = await request(app).post('/api/pieces-tiers/import-affaire').set(authHeader(c.token)).send({ project_id: projectId });
    expect(res.body).toMatchObject({ ajoutees: 1, deja_suivies: 0, non_rapproches: ['Inconnu SAS'] });
  });
});

describe('demande et portail de dépôt', () => {
  it('envoie le lien par e-mail sans conserver le jeton', async () => {
    const c = cabinet();
    const res = await demander(c, await suivre(c), 'sollicitation');
    expect(res.status).toBe(200);
    expect(sendMail.mock.calls[0][0].to).toBe('dupont@example.test');
    expect(sendMail.mock.calls[0][0].html).toContain(res.body.url);
    expect(JSON.stringify(fakeSupabaseAdmin.getTable('tiers_suivis'))).not.toContain(jetonDe(res.body.url));
  });

  it('ne compte rien quand l’envoi échoue', async () => {
    const c = cabinet();
    const id = await suivre(c);
    sendMail.mockRejectedValue(new Error('refus SMTP'));
    expect((await demander(c, id, 'sollicitation')).status).toBe(502);
    expect((await lire(c)).societes[0].sent_at).toBeNull();
  });

  it('reçoit un dépôt, que le cabinet valide avec une date', async () => {
    const c = cabinet();
    const jeton = jetonDe((await demander(c, await suivre(c), 'lien')).body.url);
    const vue = await request(app).get(`/api/public/pieces/${jeton}`);
    expect(vue.status).toBe(200);
    expect(vue.body.societe).toBe('SARL Dupont');

    const depot = await request(app).post(`/api/public/pieces/${jeton}/fichiers`).field('doc_type', 'urssaf').attach('files', faussePdf(), 'urssaf.pdf');
    expect(depot.status).toBe(201);
    const [piece] = (await lire(c)).societes[0].documents;
    expect(piece).toMatchObject({ doc_type: 'urssaf', statut: 'a_verifier', source: 'tiers' });

    const url = `/api/pieces-tiers/documents/${piece.id}`;
    expect((await request(app).put(url).set(authHeader(c.token)).send({ statut: 'valide' })).status).toBe(400);
    expect((await request(app).put(url).set(authHeader(c.token)).send({ statut: 'refuse' })).status).toBe(400);
    const emission = new Date().toISOString().slice(0, 10);
    expect((await request(app).put(url).set(authHeader(c.token)).send({ statut: 'valide', date_emission: emission })).status).toBe(200);
    const apres = (await lire(c)).societes[0];
    expect(apres.pieces.find((p: any) => p.type === 'urssaf').statut).toBe('valide');
    // Une pièce vérifiée ne se retire plus depuis le portail.
    expect((await request(app).delete(`/api/public/pieces/${jeton}/documents/${piece.id}`)).status).toBe(409);
  });

  it('refuse un jeton inconnu, expiré ou un faux PDF', async () => {
    const c = cabinet();
    const jeton = jetonDe((await demander(c, await suivre(c), 'lien')).body.url);
    expect((await request(app).get(`/api/public/pieces/pce_${'x'.repeat(43)}`)).status).toBe(404);
    const faux = await request(app).post(`/api/public/pieces/${jeton}/fichiers`).field('doc_type', 'urssaf').attach('files', Buffer.from('<html>'), 'a.pdf');
    expect(faux.status).toBe(400);
    fakeSupabaseAdmin.getTable('tiers_suivis')[0].expires_at = new Date(Date.now() - JOUR).toISOString();
    expect((await request(app).get(`/api/public/pieces/${jeton}`)).status).toBe(404);
  });
});

describe('cycle de relances et d’alertes', () => {
  it('relance à l’échéance, puis alerte une seule fois après le plafond', async () => {
    const c = cabinet();
    const id = await suivre(c);
    await request(app).put('/api/pieces-tiers/settings').set(authHeader(c.token)).send({ reminder_interval_days: 7, reminder_max: 1 });
    await demander(c, id, 'sollicitation');
    const t0 = Date.now();

    expect((await executerCycleTiers(fakeSupabaseAdmin, new Date(t0 + JOUR))).relances).toBe(0);
    expect((await executerCycleTiers(fakeSupabaseAdmin, new Date(t0 + 8 * JOUR))).relances).toBe(1);
    expect(sendMail).toHaveBeenCalledTimes(2);
    expect(sendMail.mock.calls[1][0].subject).toContain('Relance 1');

    expect((await executerCycleTiers(fakeSupabaseAdmin, new Date(t0 + 16 * JOUR))).alertes).toBe(1);
    expect((await executerCycleTiers(fakeSupabaseAdmin, new Date(t0 + 17 * JOUR))).alertes).toBe(0);
    expect(sendMail).toHaveBeenCalledTimes(2);
  });

  it('alerte quand une pièce validée approche de son échéance', async () => {
    const c = cabinet();
    await suivre(c);
    fakeSupabaseAdmin.seed('tiers_documents', [{
      id: uid('doc'), tenant_id: c.tenantId, contact_id: c.contactId, doc_type: 'urssaf', statut: 'valide',
      date_expiration: new Date(Date.now() + 10 * JOUR).toISOString().slice(0, 10), uploaded_at: new Date().toISOString(),
    }]);
    expect((await executerCycleTiers(fakeSupabaseAdmin)).alertes).toBe(1);
    expect(sendMail).not.toHaveBeenCalled();
  });
});
