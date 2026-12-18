import { describe, expect, it } from 'vitest';
import { contratAvecNomsContacts, nomContactIntervenant } from '../noteHonorairesNoms';

const contacts = [
  { id: 'c-echo', company_name: "INSTANT D'ECHO" },
  { id: 'c-perso', first_name: 'Marie', last_name: 'Durand' },
];

describe('noms des intervenants de la note d’honoraires', () => {
  it('affiche la société de la fiche contact plutôt que la fonction enregistrée comme nom', () => {
    const rec = { contact_id: 'c-echo', contact_name: "Architecte d'Intérieur", specialty: "Architecte d'Intérieur" };
    expect(nomContactIntervenant(rec, contacts)).toBe("INSTANT D'ECHO");
  });

  it('prend prénom et nom quand le contact n’a pas de société', () => {
    expect(nomContactIntervenant({ contact_id: 'c-perso', specialty: 'BET Structure' }, contacts)).toBe('Marie Durand');
  });

  it('garde le nom figé, puis la fonction, quand la fiche est introuvable', () => {
    const contrat = {
      cotraitants: [
        { contact_id: 'inconnu', contact_name: 'Ancien nom', specialty: 'Paysagiste' },
        { contact_id: null, contact_name: '', specialty: 'Économiste' },
      ],
      sous_traitants: [{ contact_id: 'c-perso', contact_name: '', specialty: 'Thermicien' }],
    };
    const out = contratAvecNomsContacts(contrat, contacts)!;
    expect(out.cotraitants!.map(c => c.contact_name || c.specialty)).toEqual(['Ancien nom', 'Économiste']);
    expect(out.sous_traitants![0].contact_name).toBe('Marie Durand');
    expect(contrat.sous_traitants[0].contact_name).toBe('');
  });

  it('rend le contrat tel quel sans contacts', () => {
    const contrat = { cotraitants: [{ contact_id: 'c-echo', contact_name: 'X' }] };
    expect(contratAvecNomsContacts(contrat, [])).toBe(contrat);
    expect(contratAvecNomsContacts(null, contacts)).toBeNull();
  });
});
