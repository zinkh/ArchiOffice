// Diffusion d'un compte-rendu : un message par destinataire, avec le PDF en pièce
// jointe et SEULEMENT les observations qui le concernent. Seul l'envoi SMTP est
// simulé ; la résolution des destinataires, la validation du PDF et le changement
// de statut passent par la vraie application.
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';

const sendMail = vi.fn();
vi.mock('nodemailer', async (importOriginal) => {
  const actual: any = await importOriginal();
  const createTransport = () => ({ sendMail });
  return { ...actual, createTransport, default: { ...actual.default, createTransport } };
});

const sendViaAccount = vi.fn();
vi.mock('../server/mailSend', () => ({ sendViaAccount: (...args: any[]) => sendViaAccount(...args) }));

import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';

let app: Express;
beforeAll(async () => { app = await getTestApp(); });
beforeEach(() => {
  sendMail.mockReset(); sendMail.mockResolvedValue({ messageId: 'm1' });
  sendViaAccount.mockReset(); sendViaAccount.mockResolvedValue({ id: 'g1' });
});

const PDF = Buffer.from('%PDF-1.4\n%contenu de test\n');

function seedOperation(tenantId: string) {
  const projectId = `p-${tenantId}`;
  const reportId = `r-${tenantId}`;
  fakeSupabaseAdmin.seed('settings', [{
    tenant_id: tenantId, smtp_host: 'smtp.test', smtp_port: '587', smtp_user: 'u', smtp_pass: 'p',
    email: 'cabinet@aazs.test', agency_name: 'AAZS',
  }]);
  fakeSupabaseAdmin.seed('projects', [{ id: projectId, tenant_id: tenantId, name: 'Villa Martin', project_code: '26014', address: '1 rue du Test' }]);
  fakeSupabaseAdmin.seed('site_reports', [{ id: reportId, tenant_id: tenantId, project_id: projectId, report_number: 12, date: '2026-03-12', statut: 'brouillon' }]);
  fakeSupabaseAdmin.seed('contacts', [
    { id: `c1-${tenantId}`, tenant_id: tenantId, first_name: 'Paul', last_name: 'Durand', company_name: 'Maçonnerie Durand', email: 'durand@ent.test' },
    { id: `c2-${tenantId}`, tenant_id: tenantId, first_name: 'Anne', last_name: 'BET', company_name: 'BET Structure', email: 'bet@ent.test' },
    { id: `c3-${tenantId}`, tenant_id: tenantId, first_name: 'Sans', last_name: 'Adresse', company_name: 'Plomberie Sud', email: '' },
  ]);
  fakeSupabaseAdmin.seed('project_lots', [
    { id: `l1-${tenantId}`, tenant_id: tenantId, project_id: projectId, lot_number: '02', lot_title: 'Gros œuvre', contact_id: `c1-${tenantId}` },
    { id: `l2-${tenantId}`, tenant_id: tenantId, project_id: projectId, lot_number: '05', lot_title: 'Plomberie', contact_id: `c3-${tenantId}` },
  ]);
  fakeSupabaseAdmin.seed('project_stakeholders', [
    { id: `s1-${tenantId}`, tenant_id: tenantId, project_id: projectId, name: 'BET', role: 'BET structure', contact_id: `c2-${tenantId}` },
  ]);
  fakeSupabaseAdmin.seed('observations', [
    { id: `o1-${tenantId}`, tenant_id: tenantId, project_id: projectId, lot_id: `l1-${tenantId}`, texte: 'Reprendre le chaînage', statut: 'À faire', number: 1, type: 'reserve' },
    { id: `o2-${tenantId}`, tenant_id: tenantId, project_id: projectId, contact_id: `c2-${tenantId}`, texte: 'Fournir la note de calcul', statut: 'En cours', number: 2, type: 'observation' },
    { id: `o3-${tenantId}`, tenant_id: tenantId, project_id: projectId, lot_id: `l2-${tenantId}`, texte: 'Reprendre le réseau EU', statut: 'À faire', number: 3, type: 'a_faire' },
  ]);
  fakeSupabaseAdmin.seed('observation_reports', ['o1', 'o2', 'o3'].map(o => ({ observation_id: `${o}-${tenantId}`, report_id: reportId })));
  return { projectId, reportId };
}

const diffuse = (token: string, reportId: string, contactIds: string[], pdf: Buffer | null = PDF) => {
  const req = request(app).post(`/api/reports/${reportId}/diffuse`).set(authHeader(token)).field('contact_ids', JSON.stringify(contactIds));
  return pdf ? req.attach('file', pdf, { filename: 'CR_12.pdf', contentType: 'application/pdf' }) : req;
};

describe('POST /api/reports/:reportId/diffuse', () => {
  it('envoie à chacun le PDF et SES observations, puis passe le compte-rendu en « diffusé »', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId);
    const { reportId } = seedOperation(tenantId);

    const res = await diffuse(token, reportId, [`c1-${tenantId}`, `c2-${tenantId}`]);
    expect(res.status).toBe(200);
    expect(res.body.sent.map((s: any) => s.email).sort()).toEqual(['bet@ent.test', 'durand@ent.test']);
    expect(res.body.statut).toBe('diffuse');
    expect(fakeSupabaseAdmin.getTable('site_reports').find((r: any) => r.id === reportId)?.statut).toBe('diffuse');

    expect(sendMail).toHaveBeenCalledTimes(2);
    const mails = Object.fromEntries(sendMail.mock.calls.map(([m]) => [m.to, m]));
    expect(mails['durand@ent.test'].text).toContain('Reprendre le chaînage');
    expect(mails['durand@ent.test'].text).not.toContain('note de calcul');
    expect(mails['durand@ent.test'].text).not.toContain('réseau EU');
    expect(mails['bet@ent.test'].text).toContain('Fournir la note de calcul');
    expect(mails['bet@ent.test'].text).not.toContain('chaînage');
    for (const m of Object.values(mails) as any[]) {
      expect(m.attachments[0].filename).toBe('CR_12.pdf');
      expect(Buffer.isBuffer(m.attachments[0].content)).toBe(true);
      expect(m.subject).toContain('n° 12');
    }
  });

  it('met les adresses saisies en copie de chaque message (sans le destinataire) et pose le cartouche de l\'agence', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId);
    const { reportId } = seedOperation(tenantId);

    const res = await diffuse(token, reportId, [`c1-${tenantId}`, `c2-${tenantId}`]).field('cc', 'moa@ville.test, bet@ent.test');
    expect(res.status).toBe(200);
    const mails = Object.fromEntries(sendMail.mock.calls.map(([m]) => [m.to, m]));
    expect(mails['durand@ent.test'].cc).toBe('moa@ville.test, bet@ent.test');
    expect(mails['bet@ent.test'].cc).toBe('moa@ville.test');
    expect(mails['durand@ent.test'].html).toContain('class="cartouche-agence"');
    expect(mails['durand@ent.test'].html).toContain('AAZS');
  });

  it('refuse une adresse en copie invalide sans rien envoyer', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId);
    const { reportId } = seedOperation(tenantId);

    const res = await diffuse(token, reportId, [`c1-${tenantId}`]).field('cc', 'pas-une-adresse');
    expect(res.status).toBe(400);
    expect(res.body.error).toContain('pas-une-adresse');
    expect(sendMail).not.toHaveBeenCalled();
  });

  it("n'écrit jamais à une adresse que le client n'a pas à choisir : un contact étranger à l'opération est ignoré", async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId);
    const { reportId } = seedOperation(tenantId);
    const otherTenant = makeTenant();
    fakeSupabaseAdmin.seed('contacts', [{ id: 'etranger', tenant_id: otherTenant, first_name: 'X', last_name: 'Y', email: 'pirate@ailleurs.test' }]);

    const res = await diffuse(token, reportId, ['etranger']);
    expect(res.status).toBe(400);
    expect(sendMail).not.toHaveBeenCalled();
    expect(fakeSupabaseAdmin.getTable('site_reports').find((r: any) => r.id === reportId)?.statut).toBe('brouillon');
  });

  it('signale un destinataire sans adresse sans bloquer les autres', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId);
    const { reportId } = seedOperation(tenantId);

    const res = await diffuse(token, reportId, [`c1-${tenantId}`, `c3-${tenantId}`]);
    expect(res.status).toBe(200);
    expect(res.body.sent).toHaveLength(1);
    expect(res.body.skipped.map((s: any) => s.name)).toEqual(['Plomberie Sud']);
  });

  it('laisse le statut inchangé et répond 502 quand aucun message ne part', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId);
    const { reportId } = seedOperation(tenantId);
    sendMail.mockRejectedValue(new Error('SMTP indisponible'));

    const res = await diffuse(token, reportId, [`c1-${tenantId}`]);
    expect(res.status).toBe(502);
    expect(res.body.failed[0].error).toContain('SMTP indisponible');
    expect(fakeSupabaseAdmin.getTable('site_reports').find((r: any) => r.id === reportId)?.statut).toBe('brouillon');
  });

  it("garde le statut « diffusé » et rapporte l'échec quand seule une partie des messages part", async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId);
    const { reportId } = seedOperation(tenantId);
    sendMail.mockImplementation(async (m: any) => { if (m.to === 'bet@ent.test') throw new Error('Boîte pleine'); return { messageId: 'ok' }; });

    const res = await diffuse(token, reportId, [`c1-${tenantId}`, `c2-${tenantId}`]);
    expect(res.status).toBe(200);
    expect(res.body.sent).toHaveLength(1);
    expect(res.body.failed.map((f: any) => f.email)).toEqual(['bet@ent.test']);
    expect(res.body.statut).toBe('diffuse');
  });

  it('envoie par la boîte Gmail connectée, PDF joint, sans SMTP de cabinet', async () => {
    const tenantId = makeTenant();
    const { token, userId } = makeUser(tenantId) as any;
    const { reportId } = seedOperation(tenantId);
    const settings = fakeSupabaseAdmin.getTable('settings').find((s: any) => s.tenant_id === tenantId);
    Object.assign(settings!, { smtp_host: null, smtp_user: null, smtp_pass: null });
    fakeSupabaseAdmin.seed('email_connections', [{ id: `e-${tenantId}`, tenant_id: tenantId, user_id: userId, provider: 'google', is_default: true, external_account_email: 'moi@gmail.test' }]);

    const res = await diffuse(token, reportId, [`c1-${tenantId}`]);
    expect(res.status).toBe(200);
    expect(sendMail).not.toHaveBeenCalled();
    expect(sendViaAccount).toHaveBeenCalledTimes(1);
    const params = sendViaAccount.mock.calls[0][2];
    expect(params.to).toBe('durand@ent.test');
    expect(params.attachments[0].filename).toBe('CR_12.pdf');
    expect(fakeSupabaseAdmin.getTable('site_reports').find((r: any) => r.id === reportId)?.statut).toBe('diffuse');
  });

  it('répond 500 explicite quand ni boîte connectée ni SMTP ne sont disponibles', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId);
    const { reportId } = seedOperation(tenantId);
    const settings = fakeSupabaseAdmin.getTable('settings').find((s: any) => s.tenant_id === tenantId);
    Object.assign(settings!, { smtp_host: null, smtp_user: null, smtp_pass: null });
    delete process.env.SMTP_HOST;

    const res = await diffuse(token, reportId, [`c1-${tenantId}`]);
    expect(res.status).toBe(500);
    expect(res.body.error).toContain('connectez votre boîte mail');
  });

  it('refuse un fichier qui n\'est pas un PDF, ou l\'absence de PDF', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId);
    const { reportId } = seedOperation(tenantId);

    expect((await diffuse(token, reportId, [`c1-${tenantId}`], Buffer.from('MZ pas un pdf'))).status).toBe(400);
    expect((await diffuse(token, reportId, [`c1-${tenantId}`], null)).status).toBe(400);
    expect(sendMail).not.toHaveBeenCalled();
  });

  it("refuse le compte-rendu d'un autre cabinet", async () => {
    const tenantA = makeTenant();
    const tenantB = makeTenant();
    const { token } = makeUser(tenantA);
    const { reportId } = seedOperation(tenantB);

    const res = await diffuse(token, reportId, [`c1-${tenantB}`]);
    expect(res.status).toBe(404);
    expect(sendMail).not.toHaveBeenCalled();
  });
});

describe('POST /api/reports/:reportId/diffuse : anciennes observations, TCE et multi-lots', () => {
  const seedOlder = (tenantId: string, projectId: string) => {
    fakeSupabaseAdmin.seed('observations', [
      { id: `old1-${tenantId}`, tenant_id: tenantId, project_id: projectId, lot_id: `l1-${tenantId}`, texte: 'Ancien point maçonnerie', statut: 'À faire', number: 10, type: 'observation' },
      { id: `old2-${tenantId}`, tenant_id: tenantId, project_id: projectId, lot_id: `l1-${tenantId}`, texte: 'Point déjà levé', statut: 'Levée', number: 11, type: 'observation' },
      { id: `old3-${tenantId}`, tenant_id: tenantId, project_id: projectId, lot_id: `l2-${tenantId}`, texte: 'Ancien point plomberie', statut: 'En cours', number: 12, type: 'observation' },
    ]);
  };

  it("n'ajoute les anciennes observations non levées que sur demande, et seulement celles du destinataire", async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId);
    const { projectId, reportId } = seedOperation(tenantId);
    seedOlder(tenantId, projectId);

    await diffuse(token, reportId, [`c1-${tenantId}`]).expect(200);
    expect(sendMail.mock.calls[0][0].text).not.toContain('Ancien point');

    sendMail.mockClear();
    const res = await diffuse(token, reportId, [`c1-${tenantId}`]).field('include_previous', '1');
    expect(res.status).toBe(200);
    const text: string = sendMail.mock.calls[0][0].text;
    expect(text).toContain('Observations antérieures non levées vous concernant (1) :');
    expect(text).toContain('Ancien point maçonnerie');
    expect(text).not.toContain('Point déjà levé');
    expect(text).not.toContain('Ancien point plomberie');
    expect(res.body.sent[0].observations).toBe(2);
  });

  it('adresse une observation TCE à toutes les entreprises de lot, pas aux intervenants sans lot', async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId);
    const { projectId, reportId } = seedOperation(tenantId);
    fakeSupabaseAdmin.seed('observations', [
      { id: `tce-${tenantId}`, tenant_id: tenantId, project_id: projectId, tce: true, lot_ids: [], texte: 'Évacuer les gravats', statut: 'À faire', number: 20, type: 'observation' },
    ]);
    fakeSupabaseAdmin.seed('observation_reports', [{ observation_id: `tce-${tenantId}`, report_id: reportId }]);

    await diffuse(token, reportId, [`c1-${tenantId}`, `c2-${tenantId}`]).expect(200);
    const mails = Object.fromEntries(sendMail.mock.calls.map(([m]) => [m.to, m.text as string]));
    expect(mails['durand@ent.test']).toContain('[TCE]');
    expect(mails['durand@ent.test']).toContain('Évacuer les gravats');
    expect(mails['bet@ent.test']).not.toContain('Évacuer les gravats');
  });
});

describe('POST /api/reports/:reportId/diffuse : intervenants des entreprises', () => {
  it("écrit à l'adresse de l'intervenant, avec les observations de son lot, sans jamais lire une adresse du client", async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId);
    const { projectId, reportId } = seedOperation(tenantId);
    fakeSupabaseAdmin.seed('lot_intervenants', [
      { id: `i1-${tenantId}`, tenant_id: tenantId, project_id: projectId, lot_id: `l1-${tenantId}`, entreprise: 'Maçonnerie Durand', nom: 'Léa Roux', role: 'Chef de chantier', email: 'lea@ent.test' },
    ]);

    const res = await diffuse(token, reportId, [`intervenant:i1-${tenantId}`]);
    expect(res.status).toBe(200);
    expect(res.body.sent.map((s: any) => [s.name, s.email])).toEqual([['Léa Roux', 'lea@ent.test']]);
    expect(sendMail).toHaveBeenCalledTimes(1);
    const [mail] = sendMail.mock.calls[0];
    expect(mail.to).toBe('lea@ent.test');
    expect(mail.text).toContain('Reprendre le chaînage');
    expect(mail.text).not.toContain('réseau EU');
  });

  it("ignore l'intervenant d'une autre opération ou d'un autre cabinet, et signale celui sans adresse", async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId);
    const { projectId, reportId } = seedOperation(tenantId);
    const autre = makeTenant();
    fakeSupabaseAdmin.seed('lot_intervenants', [
      { id: `i-sans-${tenantId}`, tenant_id: tenantId, project_id: projectId, lot_id: `l1-${tenantId}`, entreprise: 'X', nom: 'Sans mail', email: null },
      { id: `i-etranger-${autre}`, tenant_id: autre, project_id: `p-${autre}`, lot_id: `l1-${autre}`, entreprise: 'Y', nom: 'Étranger', email: 'etranger@ent.test' },
    ]);

    const res = await diffuse(token, reportId, [`c1-${tenantId}`, `intervenant:i-sans-${tenantId}`, `intervenant:i-etranger-${autre}`]);
    expect(res.status).toBe(200);
    expect(res.body.sent.map((s: any) => s.email)).toEqual(['durand@ent.test']);
    expect(res.body.skipped.map((s: any) => s.name)).toEqual(['Sans mail']);
    expect(sendMail.mock.calls.map(([m]) => m.to)).not.toContain('etranger@ent.test');
  });
});

describe('POST /api/reports/:reportId/diffuse : intervenant lié à un contact', () => {
  it("écrit à l'adresse ACTUELLE de la fiche contact, pas à l'instantané de la ligne", async () => {
    const tenantId = makeTenant();
    const { token } = makeUser(tenantId);
    const { projectId, reportId } = seedOperation(tenantId);
    fakeSupabaseAdmin.seed('contacts', [
      { id: `ci-${tenantId}`, tenant_id: tenantId, first_name: 'Léa', last_name: 'Roux', company_name: 'Maçonnerie Durand', email: 'lea.nouvelle@ent.test' },
    ]);
    fakeSupabaseAdmin.seed('lot_intervenants', [
      { id: `i1-${tenantId}`, tenant_id: tenantId, project_id: projectId, lot_id: `l1-${tenantId}`, entreprise: 'Maçonnerie Durand', contact_id: `ci-${tenantId}`, nom: 'Léa Roux', role: 'Chef de chantier', email: 'lea.ancienne@ent.test' },
    ]);

    const res = await diffuse(token, reportId, [`intervenant:i1-${tenantId}`]);
    expect(res.status).toBe(200);
    expect(res.body.sent.map((s: any) => [s.name, s.email])).toEqual([['Léa Roux', 'lea.nouvelle@ent.test']]);
    expect(sendMail.mock.calls[0][0].text).toContain('Reprendre le chaînage');
  });
});

describe('POST /api/reports/:reportId/diffuse : en arrière-plan (background=1)', () => {
  const lancer = (token: string, reportId: string, contactIds: string[]) =>
    diffuse(token, reportId, contactIds).field('background', '1');

  const attendreFin = async (token: string, reportId: string) => {
    for (let i = 0; i < 100; i++) {
      const r = await request(app).get(`/api/reports/${reportId}/diffuse/progress`).set(authHeader(token));
      if (r.body.finished) return r.body;
      await new Promise(res => setTimeout(res, 20));
    }
    throw new Error('envoi jamais terminé');
  };

  it('répond 202 sans attendre les envois, puis rend le bilan et passe le compte-rendu en « diffusé »', async () => {
    const tenantId = makeTenant(); const user = makeUser(tenantId);
    const { reportId } = seedOperation(tenantId);
    const token = user.token;
    const res = await lancer(token, reportId, [`c1-${tenantId}`, `c2-${tenantId}`]);
    expect(res.status).toBe(202);
    expect(res.body).toMatchObject({ pending: true, background: true, total: 2 });

    const fin = await attendreFin(token, reportId);
    expect(fin.done).toBe(2);
    expect(fin.sent).toHaveLength(2);
    expect(fin.failed).toHaveLength(0);
    expect(fin.statut).toBe('diffuse');
    expect(sendMail).toHaveBeenCalledTimes(2);
    expect(fakeSupabaseAdmin.getTable('site_reports').find((r: any) => r.id === reportId)?.statut).toBe('diffuse');
  });

  it('refuse un second lancement tant que le premier tourne (pas de doublon)', async () => {
    const tenantId = makeTenant(); const user = makeUser(tenantId);
    const { reportId } = seedOperation(tenantId);
    let release: () => void = () => {};
    sendMail.mockImplementation(() => new Promise(resolve => { release = () => resolve({ messageId: 'm' }); }));

    const first = await lancer(user.token, reportId, [`c1-${tenantId}`]);
    expect(first.status).toBe(202);
    const second = await lancer(user.token, reportId, [`c1-${tenantId}`]);
    expect(second.status).toBe(409);
    expect(second.body.code).toBe('DIFFUSION_RUNNING');

    release();
    await attendreFin(user.token, reportId);
    expect(sendMail).toHaveBeenCalledTimes(1);
  });

  it("ne montre pas l'avancement d'un autre cabinet", async () => {
    const tenantId = makeTenant(); const user = makeUser(tenantId);
    const intruder = makeUser(makeTenant());
    const { reportId } = seedOperation(tenantId);
    await lancer(user.token, reportId, [`c1-${tenantId}`]);
    await attendreFin(user.token, reportId);
    const r = await request(app).get(`/api/reports/${reportId}/diffuse/progress`).set(authHeader(intruder.token));
    expect(r.body.found).toBe(false);
  });
});
