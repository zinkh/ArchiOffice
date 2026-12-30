import { describe, expect, it } from 'vitest';
import { articlesDuContrat, assuranceDuContrat, estConsommateur, lignesHonoraires, type ArticleContrat } from '../contratTexte';
import { groupeDeMission, phasesDeMission } from '../contratPhases';
import type { ContratMOE } from '../../types';
import type { AgencySettings } from '../proposalExport';

const settings = { agencyName: 'Agence Exemple', address: '1 place Centrale' } as AgencySettings;
const ctx = { settings, identites: new Map() };
const contrat = (extra: Partial<ContratMOE> = {}): ContratMOE => ({
  id: 'k1', status: 'Brouillon', type_contrat: 'rehabilitation', type_moa: 'prive', mode_honoraires: 'forfait', montant_honoraires: 10000,
  client_name: 'Camille Exemple', intitule_projet: 'Rénovation', date_debut: '2027-01-04', date_fin: '2027-05-03', budget_previsionnel: 100000,
  missions_list: [
    { id: 'esq', name: 'Esquisse', pct: 33.3333, incluse: true, duree_jours: 20, debut_jours: 0 },
    { id: 'aps', name: 'APS', pct: 33.3333, incluse: true, duree_jours: 10, debut_jours: 20 },
    { id: 'det', name: 'DET', pct: 33.3334, incluse: true, duree_jours: 90, debut_jours: 30 },
  ],
  details: { proposition_reference: 'DEVIS-2026-028', maitre_ouvrage: { type: 'particulier' }, programme: 'Programme détaillé.' },
  ...extra,
} as ContratMOE);
const lire = (articles: ArticleContrat[]): string => JSON.stringify(articles).replace(/[\u00a0\u202f]/g, ' ');

describe('articlesDuContrat', () => {
  it('porte les quinze rubriques du contrat de l\'Ordre, dans l\'ordre', () => {
    expect(articlesDuContrat(contrat(), ctx).map(a => a.titre)).toMatchInlineSnapshot(`
      [
        "Parties contractantes",
        "Informations concernant le projet",
        "Pièces contractuelles",
        "Budget des travaux et montant de la rémunération",
        "Contenu des éléments de mission",
        "Durée de la mission et délais d'exécution",
        "Approbation des livrables et des éléments de mission",
        "Modalités de rémunération",
        "Modalités de règlement",
        "Droits et obligations des parties",
        "Obligations d'assurance des parties",
        "Propriété intellectuelle",
        "Suspension de la mission",
        "Litiges",
        "Résiliation du contrat",
      ]
    `);
  });

  it('imprime les données de la proposition, les dates et les délais', () => {
    const texte = lire(articlesDuContrat(contrat(), ctx));
    for (const attendu of ['DEVIS-2026-028', 'Programme détaillé.', '04/01/2027', '03/05/2027', '20 jours', 'du 04/01/2027 au 23/01/2027', '10 000,00 €', '12 000,00 €']) {
      expect(texte).toContain(attendu);
    }
  });

  it('réserve la rétractation et le médiateur de la consommation aux particuliers', () => {
    expect(lire(articlesDuContrat(contrat(), ctx))).toMatch(/rétractation/i);
    const societe = contrat({ details: { maitre_ouvrage: { type: 'societe', societe: 'SCI Exemple' } } });
    expect(lire(articlesDuContrat(societe, ctx))).not.toMatch(/rétractation/i);
    expect(lire(articlesDuContrat(contrat({ type_moa: 'public' }), ctx))).toMatch(/commande publique/);
  });

  it('n\'invente rien : une donnée absente est à compléter, une condition facultative est omise', () => {
    const texte = lire(articlesDuContrat(contrat({ montant_honoraires: undefined, date_debut: undefined, date_fin: undefined }), ctx));
    expect(texte).toContain('à compléter');
    expect(texte).not.toMatch(/undefined|NaN|null|taux horaire de l'architecte/);
  });

  it('n\'emploie aucun tiret quadratin', () => {
    expect(lire(articlesDuContrat(contrat({ penalites_retard: 50 }), ctx, ['Annexe']))).not.toContain('—');
  });
});

describe('montants et parties', () => {
  it('répartit les honoraires au centime près', () => {
    const lignes = lignesHonoraires(contrat());
    expect(Math.round(lignes.reduce((s, l) => s + l.ht, 0) * 100)).toBe(1000000);
  });

  it('laisse visible une répartition incomplète', () => {
    const c = contrat({ missions_list: [{ id: 'esq', name: 'Esquisse', pct: 40, incluse: true }] });
    expect(lignesHonoraires(c)[0].ht).toBe(4000);
  });

  it('reconnaît un consommateur', () => {
    expect(estConsommateur(contrat({ details: {} }), ctx)).toBe(true);
    expect(estConsommateur(contrat({ details: { maitre_ouvrage: { rcs: '123' } } }), ctx)).toBe(false);
    expect(estConsommateur(contrat({ type_moa: 'copropriete' }), ctx)).toBe(false);
  });

  it('ne donne le numéro MAF qu\'à la MAF', () => {
    const maf = { maf_enabled: true, maf_numero_adherent: '123' } as AgencySettings;
    expect(assuranceDuContrat({}, maf)).toEqual({ assureur: 'MAF', police: '123' });
    expect(assuranceDuContrat({ assureur: 'Autre' }, maf)).toEqual({ assureur: 'Autre', police: undefined });
  });
});

describe('phases des missions', () => {
  it('reconnaît les intitulés du cabinet', () => {
    expect(phasesDeMission({ id: 'x', name: 'Esquisse / Diag / PC' })).toEqual(['diag', 'esq', 'pc']);
    expect(phasesDeMission({ id: 'x', name: 'A.P.S.' })).toEqual(['aps']);
    expect(groupeDeMission({ id: 'x', name: 'Direction des travaux (DET)' })).toBe('travaux');
  });
});
