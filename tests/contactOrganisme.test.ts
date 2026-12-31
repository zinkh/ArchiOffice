// Organisme d'un contact : le texte et le rattachement ne forment qu'un seul champ.
import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { getTestApp, fakeSupabaseAdmin, makeTenant, makeUser, authHeader } from './testServer';

let app: Express;
beforeAll(async () => { app = await getTestApp(); });

function seed() {
  const tenantId = makeTenant();
  const user = makeUser(tenantId, 'admin');
  const autre = makeTenant();
  const id = (s: string) => `${tenantId}-${s}`;
  fakeSupabaseAdmin.seed('contacts', [
    { id: id('org'), tenant_id: tenantId, first_name: '', last_name: '', company_name: 'Ville de Nancy' },
    { id: id('org2'), tenant_id: tenantId, first_name: '', last_name: '', company_name: 'Association Selia' },
    { id: id('perso'), tenant_id: tenantId, first_name: '', last_name: '', company_name: 'Privé', is_personal: true, owner_user_id: 'autre-utilisateur' },
    { id: id('p'), tenant_id: tenantId, first_name: 'Claire', last_name: 'Aubry', company_name: 'M.M IMOB' },
    { id: id('q'), tenant_id: tenantId, first_name: 'Paul', last_name: 'Roy', company_name: 'm.m. imob' },
    { id: `${autre}-org`, tenant_id: autre, first_name: '', last_name: '', company_name: 'Commune de Toul' },
  ]);
  const put = (s: string, body: object) => request(app).put(`/api/contacts/${id(s)}`).set(authHeader(user.token)).send(body);
  const post = (body: object) => request(app).post('/api/contacts').set(authHeader(user.token)).send(body);
  const row = (s: string) => fakeSupabaseAdmin.getTable('contacts').find((c: any) => c.id === id(s)) as any;
  return { id, put, post, row };
}

describe('organisme d’un contact', () => {
  it('rattacher reprend le nom de la fiche, détacher vide le champ', async () => {
    const { id, put, row } = seed();
    expect((await put('p', { company_contact_id: id('org') })).status).toBe(200);
    expect(row('p')).toMatchObject({ company_contact_id: id('org'), company_name: 'Ville de Nancy' });
    await put('p', { company_contact_id: null });
    expect(row('p')).toMatchObject({ company_contact_id: null, company_name: '' });
  });

  it('un nom saisi rattache à la fiche du même nom, sinon reste un texte', async () => {
    const { id, put, row } = seed();
    await put('p', { company_name: 'VILLE DE NANCY' });
    expect(row('p')).toMatchObject({ company_contact_id: id('org'), company_name: 'Ville de Nancy' });
    await put('p', { company_name: 'Inconnu' });
    expect(row('p')).toMatchObject({ company_contact_id: null, company_name: 'Inconnu' });
    await put('p', { company_name: 'Commune de Toul' }); // fiche d'un autre cabinet
    expect(row('p').company_contact_id).toBeNull();
  });

  it('créer la fiche rattache toutes les personnes qui portaient ce nom', async () => {
    const { id, post, row } = seed();
    expect((await post({ id: id('mm'), company_name: 'M.M IMOB', category: 'Client' })).status).toBe(201);
    expect(row('p').company_contact_id).toBe(id('mm'));
    expect(row('q')).toMatchObject({ company_contact_id: id('mm'), company_name: 'M.M IMOB' });
  });

  it('renommer la fiche renomme l’organisme de ses interlocuteurs ; une autre écriture ne touche à rien', async () => {
    const { id, put, row } = seed();
    await put('p', { company_contact_id: id('org2') });
    await put('org2', { company_name: 'Selia' });
    expect(row('p').company_name).toBe('Selia');
    await put('p', { phone: '0383000000' });
    expect(row('p')).toMatchObject({ company_contact_id: id('org2'), company_name: 'Selia' });
  });

  it('refuse la fiche personnelle d’un autre utilisateur et ne rattache pas une fiche à son homonyme', async () => {
    const { id, put, post, row } = seed();
    expect((await put('p', { company_contact_id: id('perso') })).status).toBe(400);
    await post({ id: id('double'), company_name: 'Ville de Nancy', company_contact_id: id('org') });
    expect(row('double').company_contact_id).toBeNull();
  });
});
