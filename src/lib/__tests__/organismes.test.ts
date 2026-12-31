import { describe, expect, it } from 'vitest';
import { estFicheOrganisme, normaliserOrganisme, planAlignement } from '../organismes';

const org = (id: string, company_name: string, autre = {}) => ({ id, first_name: '', last_name: '', company_name, ...autre });
const personne = (id: string, company_name: string, autre = {}) => ({ id, first_name: 'Claire', last_name: 'Aubry', company_name, ...autre });

describe('organismes', () => {
  it('compare sans accents, casse ni ponctuation, mais garde la forme juridique', () => {
    expect(normaliserOrganisme('Métropole du Grand-Nancy')).toBe(normaliserOrganisme('METROPOLE DU GRAND NANCY'));
    expect(normaliserOrganisme('SCI Dupont')).not.toBe(normaliserOrganisme('SARL Dupont'));
  });

  it('reconnaît une fiche d’organisme, y compris le nom répété par les imports de factures', () => {
    expect(estFicheOrganisme(org('a', 'Selia'))).toBe(true);
    expect(estFicheOrganisme({ first_name: '', last_name: 'SELIA', company_name: 'Selia' })).toBe(true);
    expect(estFicheOrganisme(personne('p', 'Selia'))).toBe(false);
    expect(estFicheOrganisme(personne('p', ''))).toBe(false);
  });

  it('rattache un nom identique à la seule fiche existante et réaligne un texte divergent', () => {
    const plan = planAlignement([org('a', 'Selia'), personne('p1', 'SELIA'), personne('p2', 'Ancien nom', { company_contact_id: 'a' }), personne('p3', 'Selia', { company_contact_id: 'a' })]);
    expect(plan.map(l => [l.organisme.id, l.personnes])).toEqual([['a', ['p1', 'p2']]]);
  });

  it('ne devine pas : homonymes, fiche personnelle, fiche déjà rattachée, nom inconnu', () => {
    expect(planAlignement([org('a', 'Selia'), org('b', 'Sélia'), personne('p', 'Selia')])).toEqual([]);
    expect(planAlignement([org('a', 'Selia', { is_personal: true }), personne('p', 'Selia')])).toEqual([]);
    expect(planAlignement([org('a', 'Selia', { company_contact_id: 'z' }), personne('p', 'Selia')])).toEqual([]);
    expect(planAlignement([org('a', 'Selia'), personne('p', 'M.M IMOB'), personne('q', '')])).toEqual([]);
  });
});
