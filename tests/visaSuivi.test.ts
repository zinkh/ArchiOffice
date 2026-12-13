// Suivi des VISA : fiches par lot et par entreprise, numérotation des envois, lignes et indices,
// statut calculé, récapitulatif, et étanchéité entre cabinets.
import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';

let app: Express;

beforeAll(async () => {
  app = await getTestApp();
});

const base = (p: string) => `/api/projects/${p}/visa-suivi`;

function monter() {
  const tenantId = makeTenant();
  const { token } = makeUser(tenantId);
  const projectId = `p-${tenantId}`;
  const lot1 = `lot1-${tenantId}`;
  const lot2 = `lot2-${tenantId}`;
  fakeSupabaseAdmin.seed('projects', [{ id: projectId, tenant_id: tenantId }]);
  fakeSupabaseAdmin.seed('project_lots', [
    { id: lot1, tenant_id: tenantId, project_id: projectId, lot_number: '05', lot_title: 'Couverture' },
    { id: lot2, tenant_id: tenantId, project_id: projectId, lot_number: '06', lot_title: 'Menuiseries' },
  ]);
  fakeSupabaseAdmin.seed('contacts', [{ id: `c-${tenantId}`, tenant_id: tenantId, company_name: 'Toitures Martin' }]);
  return { tenantId, token, projectId, lot1, lot2, contactId: `c-${tenantId}` };
}

const ligne = (extra: Record<string, unknown> = {}) => ({
  type: 'plan', designation: 'Plan de toiture', emetteur: 'Martin', indice: 'A', date_reception: '2025-10-07', ...extra,
});

describe('Suivi VISA : fiches et numérotation', () => {
  it("numérote les envois par affaire, lot et entreprise, sans mélanger les entreprises", async () => {
    const { token, projectId, lot1, lot2, contactId } = monter();
    const creer = (corps: Record<string, unknown>) =>
      request(app).post(`${base(projectId)}/fiches`).set(authHeader(token)).send(corps);

    const a1 = await creer({ lot_id: lot1, contact_id: contactId, lignes: [ligne()] });
    const a2 = await creer({ lot_id: lot1, contact_id: contactId });
    const autre = await creer({ lot_id: lot1, entreprise_nom: 'Zinguerie Durand' });
    const autreLot = await creer({ lot_id: lot2, contact_id: contactId });

    expect([a1.status, a2.status, autre.status, autreLot.status]).toEqual([201, 201, 201, 201]);
    expect(a1.body.numero_envoi).toBe(1);
    expect(a2.body.numero_envoi).toBe(2);
    expect(autre.body.numero_envoi).toBe(1);
    expect(autreLot.body.numero_envoi).toBe(1);
    expect(a1.body.entreprise_nom).toBe('Toitures Martin');
    expect(a1.body.lignes).toHaveLength(1);
  });

  it('refuse un lot, un contact ou une affaire d’un autre cabinet, avec le même message qu’un identifiant inexistant', async () => {
    const mien = monter();
    const autre = monter();
    const creer = (corps: Record<string, unknown>, projectId = mien.projectId) =>
      request(app).post(`${base(projectId)}/fiches`).set(authHeader(mien.token)).send(corps);

    const lotEtranger = await creer({ lot_id: autre.lot1, contact_id: mien.contactId });
    const lotInexistant = await creer({ lot_id: 'nope', contact_id: mien.contactId });
    expect(lotEtranger.status).toBe(400);
    expect(lotEtranger.body.error).toBe(lotInexistant.body.error);

    const contactEtranger = await creer({ lot_id: mien.lot1, contact_id: autre.contactId });
    expect(contactEtranger.status).toBe(400);

    const affaireEtrangere = await creer({ lot_id: autre.lot1, contact_id: autre.contactId }, autre.projectId);
    expect(affaireEtrangere.status).toBe(404);
    expect(fakeSupabaseAdmin.getTable('visas').filter(v => v.tenant_id === autre.tenantId)).toHaveLength(0);
  });

  it('ne lit, ne modifie ni ne supprime la fiche d’un autre cabinet', async () => {
    const mien = monter();
    const autre = monter();
    const fiche = await request(app).post(`${base(autre.projectId)}/fiches`).set(authHeader(autre.token))
      .send({ lot_id: autre.lot1, contact_id: autre.contactId, lignes: [ligne()] });
    const ficheId = fiche.body.id;
    const ligneId = fiche.body.lignes[0].id;

    // Même en passant par l'affaire du cabinet courant, la fiche étrangère reste introuvable.
    const lire = await request(app).get(`${base(mien.projectId)}/fiches/${ficheId}`).set(authHeader(mien.token));
    const modifier = await request(app).put(`${base(mien.projectId)}/lignes/${ligneId}`).set(authHeader(mien.token)).send({ etat: 'V' });
    const supprimer = await request(app).delete(`${base(mien.projectId)}/fiches/${ficheId}`).set(authHeader(mien.token));
    const etranger = await request(app).get(base(autre.projectId)).set(authHeader(mien.token));

    expect(lire.status).toBe(404);
    expect(modifier.status).toBe(404);
    expect(supprimer.status).toBe(404);
    expect(etranger.status).toBe(404);
    expect(fakeSupabaseAdmin.getTable('visa_documents').find(l => l.id === ligneId)?.etat).toBe('en_attente');
    expect(fakeSupabaseAdmin.getTable('visas').find(v => v.id === ficheId)).toBeDefined();
  });

  it('refuse une ligne invalide sans laisser de fiche vide', async () => {
    const { token, projectId, lot1, contactId } = monter();
    const res = await request(app).post(`${base(projectId)}/fiches`).set(authHeader(token))
      .send({ lot_id: lot1, contact_id: contactId, lignes: [ligne(), ligne({ designation: '' })] });
    expect(res.status).toBe(400);
    const dateMauvaise = await request(app).post(`${base(projectId)}/fiches`).set(authHeader(token))
      .send({ lot_id: lot1, contact_id: contactId, lignes: [ligne({ date_reception: '07/10/2025' })] });
    expect(dateMauvaise.status).toBe(400);
    const etatMauvais = await request(app).post(`${base(projectId)}/fiches`).set(authHeader(token))
      .send({ lot_id: lot1, contact_id: contactId, lignes: [ligne({ etat: 'OK' })] });
    expect(etatMauvais.status).toBe(400);
    expect(fakeSupabaseAdmin.getTable('visas').filter(v => v.project_id === projectId)).toHaveLength(0);
  });
});

describe('Suivi VISA : lignes, états et statut calculé', () => {
  it('calcule le statut de la fiche depuis ses lignes et applique un état à une sélection', async () => {
    const { token, projectId, lot1, contactId } = monter();
    const fiche = await request(app).post(`${base(projectId)}/fiches`).set(authHeader(token)).send({
      lot_id: lot1, contact_id: contactId,
      lignes: [ligne(), ligne({ designation: 'Note de calcul', type: 'dossier_technique' })],
    });
    const [l1, l2] = fiche.body.lignes;
    expect(fiche.body.status).toBe('pending');

    const sel = await request(app).post(`${base(projectId)}/fiches/${fiche.body.id}/etat`).set(authHeader(token))
      .send({ ligne_ids: [l1.id], etat: 'V' });
    expect(sel.status).toBe(200);
    expect(sel.body.status).toBe('pending');

    const vo = await request(app).put(`${base(projectId)}/lignes/${l2.id}`).set(authHeader(token)).send({ etat: 'VO' });
    expect(vo.body.status).toBe('commented');

    const refus = await request(app).put(`${base(projectId)}/lignes/${l1.id}`).set(authHeader(token)).send({ etat: 'R' });
    expect(refus.body.status).toBe('rejected');
    expect(fakeSupabaseAdmin.getTable('visas').find(v => v.id === fiche.body.id)?.status).toBe('rejected');

    const horsFiche = await request(app).post(`${base(projectId)}/fiches/${fiche.body.id}/etat`).set(authHeader(token))
      .send({ ligne_ids: ['inconnue'], etat: 'V' });
    expect(horsFiche.status).toBe(404);
  });

  it('un nouvel indice crée une nouvelle ligne et le récapitulatif montre le dernier, l’historique restant consultable', async () => {
    const { token, projectId, lot1, contactId } = monter();
    const fiche = await request(app).post(`${base(projectId)}/fiches`).set(authHeader(token)).send({
      lot_id: lot1, contact_id: contactId, lignes: [ligne({ etat: 'R' })],
    });
    const source = fiche.body.lignes[0];
    const nouveau = await request(app).post(`${base(projectId)}/lignes/${source.id}/indice`).set(authHeader(token))
      .send({ indice: 'B', date_reception: '2025-11-03' });
    expect(nouveau.status).toBe(201);
    expect(nouveau.body.ligne.indice).toBe('B');
    expect(nouveau.body.ligne.suite_key).toBe(source.suite_key);
    expect(nouveau.body.ligne.etat).toBe('en_attente');
    expect(fakeSupabaseAdmin.getTable('visa_documents').filter(l => l.visa_id === fiche.body.id)).toHaveLength(2);

    const recap = await request(app).get(`${base(projectId)}/recap`).set(authHeader(token));
    expect(recap.body.lignes).toHaveLength(1);
    expect(recap.body.lignes[0].indice).toBe('B');

    // Filtrer sur « R » ne ressort pas l'ancien indice refusé : il a été remplacé.
    const refuses = await request(app).get(`${base(projectId)}/recap`).query({ etat: 'R' }).set(authHeader(token));
    expect(refuses.body.lignes).toHaveLength(0);

    const historique = await request(app).get(`${base(projectId)}/recap`).query({ historique: '1' }).set(authHeader(token));
    expect(historique.body.lignes).toHaveLength(2);
    expect(historique.body.indicateurs.total).toBe(2);
  });

  it('filtre le récapitulatif par lot, entreprise et période de réception', async () => {
    const { token, projectId, lot1, lot2, contactId } = monter();
    const creer = (corps: Record<string, unknown>) => request(app).post(`${base(projectId)}/fiches`).set(authHeader(token)).send(corps);
    await creer({ lot_id: lot1, contact_id: contactId, lignes: [ligne({ date_reception: '2025-10-07' })] });
    await creer({ lot_id: lot2, entreprise_nom: 'Menuiseries Roux', lignes: [ligne({ designation: 'Plan de baies', date_reception: '2025-12-01' })] });

    const parLot = await request(app).get(`${base(projectId)}/recap`).query({ lot_id: lot2 }).set(authHeader(token));
    expect(parLot.body.lignes.map((l: any) => l.designation)).toEqual(['Plan de baies']);

    const cle = parLot.body.entreprises.find((e: any) => e.nom === 'Menuiseries Roux').key;
    const parEntreprise = await request(app).get(`${base(projectId)}/recap`).query({ entreprise_key: cle }).set(authHeader(token));
    expect(parEntreprise.body.lignes).toHaveLength(1);

    const periode = await request(app).get(`${base(projectId)}/recap`).query({ du: '2025-11-01', au: '2025-12-31' }).set(authHeader(token));
    expect(periode.body.lignes.map((l: any) => l.designation)).toEqual(['Plan de baies']);

    const mauvais = await request(app).get(`${base(projectId)}/recap`).query({ etat: 'ZZ' }).set(authHeader(token));
    expect(mauvais.status).toBe(400);
  });

  it('gère les documents à fournir d’un lot et refuse un lot étranger', async () => {
    const mien = monter();
    const autre = monter();
    const ok = await request(app).post(`${base(mien.projectId)}/a-fournir`).set(authHeader(mien.token))
      .send({ lot_id: mien.lot1, designation: 'Avis technique tuiles', type: 'dossier_technique' });
    expect(ok.status).toBe(201);
    const refus = await request(app).post(`${base(mien.projectId)}/a-fournir`).set(authHeader(mien.token))
      .send({ lot_id: autre.lot1, designation: 'Intrus' });
    expect(refus.status).toBe(400);

    const liste = await request(app).get(base(mien.projectId)).set(authHeader(mien.token));
    expect(liste.body.a_fournir).toHaveLength(1);
    const suppr = await request(app).delete(`${base(mien.projectId)}/a-fournir/${ok.body.id}`).set(authHeader(mien.token));
    expect(suppr.status).toBe(200);
  });

  it('laisse intactes les fiches d’avant le suivi', async () => {
    const { tenantId, token, projectId } = monter();
    fakeSupabaseAdmin.seed('visas', [{ id: 'ancienne', tenant_id: tenantId, project_id: projectId, title: 'Visa fondations', date: '2024-01-10', status: 'approved', document_url: 'ext://x' }]);
    const liste = await request(app).get(base(projectId)).set(authHeader(token));
    const ancienne = liste.body.fiches.find((f: any) => f.id === 'ancienne');
    expect(ancienne.lignes).toEqual([]);
    expect(ancienne.status).toBe('approved');
    expect(ancienne.numero_envoi ?? null).toBeNull();
  });
});
