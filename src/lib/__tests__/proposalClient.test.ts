import { describe, expect, it } from 'vitest';
import { clientFieldsFromContact, contactPatchFromProposal, fillMissingClientFields } from '../proposalClient';

describe('coordonnées client d\'une proposition', () => {
  const contact = { id: 'c', address_work_street: '2 rue du Haut', zip: '54140', phone: '', email: 'a@b.fr' };

  it('remplit seulement les champs vides de la proposition depuis le contact', () => {
    const out = fillMissingClientFields({ adresse_client: '', cp_client: '99999', email_client: '' }, contact);
    expect(out).toMatchObject({ adresse_client: '2 rue du Haut', cp_client: '99999', email_client: 'a@b.fr' });
    expect(out.telephone).toBeUndefined();
  });

  it('complète les champs vides du contact, sans écraser les valeurs présentes', () => {
    const patch = contactPatchFromProposal({ adresse_client: 'autre', ville_client: 'JARVILLE', telephone: '0383000000', cp_client: '1' }, contact);
    expect(patch).toEqual({ city: 'JARVILLE', phone: '03 83 00 00 00' });
  });

  it('lit l\'adresse, le téléphone et le mail personnels quand la fiche n\'a que ceux-là', () => {
    const domicile = {
      address_home_street: '19 Rue Guinet', address_home_zip: '54000', address_home_city: 'NANCY',
      phone_home: '0383111111', phone_mobile: '0611223344', email_home: 'h@b.fr',
    };
    expect(fillMissingClientFields({}, domicile)).toMatchObject({
      adresse_client: '19 Rue Guinet', cp_client: '54000', ville_client: 'NANCY',
      telephone: '03 83 11 11 11', portable: '06 11 22 33 44', email_client: 'h@b.fr',
    });
  });

  it('prend code postal et ville du même bloc que la rue quand ils y sont', () => {
    const out = fillMissingClientFields({}, {
      address_work_street: '2 rue du Haut', address_work_zip: '54140', address_work_city: 'JARVILLE',
      address_home_zip: '54000', address_home_city: 'NANCY',
    });
    expect(out).toMatchObject({ adresse_client: '2 rue du Haut', cp_client: '54140', ville_client: 'JARVILLE' });
  });

  it('complète le code postal et la ville d\'une adresse déjà saisie', () => {
    const out = fillMissingClientFields({ adresse_client: '19 Rue Guinet' }, { address_home_street: '19 Rue Guinet', address_home_zip: '54000', address_home_city: 'NANCY' });
    expect(out).toMatchObject({ adresse_client: '19 Rue Guinet', cp_client: '54000', ville_client: 'NANCY' });
  });

  it('au choix du client, la fiche remplace tout et vide ce qu\'elle ne renseigne pas', () => {
    const out = clientFieldsFromContact({ address: '5 rue A', zip: '54000', city: 'NANCY', email: 'a@b.fr' });
    expect(out).toEqual({ adresse_client: '5 rue A', cp_client: '54000', ville_client: 'NANCY', telephone: '', portable: '', email_client: 'a@b.fr' });
    expect(clientFieldsFromContact(undefined).adresse_client).toBe('');
  });

  it('sans contact, rien à faire', () => {
    expect(contactPatchFromProposal({ telephone: '1' }, undefined)).toEqual({});
  });
});
