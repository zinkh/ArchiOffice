import { describe, expect, it } from 'vitest';
import { adresseContact, adresseEntreprise } from '../entrepriseAdresse';
import { trierObservations } from '../observationOrder';
import type { Contact } from '../../types';

const fiche = (p: Partial<Contact>) => ({ id: 'x', first_name: '', last_name: '', email: '', phone: '', address: '', zip: '', city: '', state: '', country: '', ...p }) as Contact;

describe('adresseContact', () => {
  it('préfère l’adresse professionnelle', () => {
    expect(adresseContact(fiche({ address_work_street: '3 rue A', address_work_zip: '54000', address_work_city: 'Nancy', address: 'autre' }))).toBe('3 rue A, 54000 Nancy');
  });
  it('retombe sur l’adresse d’affichage, vide sinon', () => {
    expect(adresseContact(fiche({ address: '1 rue B', zip: '57000', city: 'Metz' }))).toBe('1 rue B, 57000 Metz');
    expect(adresseContact(fiche({}))).toBe('');
  });
});

describe('adresseEntreprise', () => {
  const societe = fiche({ id: 's', company_name: 'Eiffage Route Nord Est', address: '5 av. C', zip: '54500', city: 'Vandœuvre' });
  const personne = fiche({ id: 'p', first_name: 'Aymeric', last_name: 'Lefort', company_name: 'EIFFAGE ROUTE NORD EST', company_contact_id: 's' });
  it('suit la société de rattachement de la fiche du lot', () => {
    expect(adresseEntreprise('x', [societe, personne], 'p')).toBe('5 av. C, 54500 Vandœuvre');
  });
  it('trouve la fiche par le nom de l’entreprise, sans casse ni accent', () => {
    expect(adresseEntreprise('eiffage route nord est', [personne, societe])).toBe('5 av. C, 54500 Vandœuvre');
  });
  it('renvoie vide si rien ne correspond', () => {
    expect(adresseEntreprise('Inconnue', [societe])).toBe('');
  });
});

describe('trierObservations', () => {
  const l = [{ number: 2 }, { number: 10 }, { number: 1 }];
  it('croissant par défaut, décroissant pour « récentes »', () => {
    expect(trierObservations(l, 'anciennes').map(o => o.number)).toEqual([1, 2, 10]);
    expect(trierObservations(l, 'recentes').map(o => o.number)).toEqual([10, 2, 1]);
    expect(l.map(o => o.number)).toEqual([2, 10, 1]);
  });
});
