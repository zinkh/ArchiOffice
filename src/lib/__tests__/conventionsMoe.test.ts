import { describe, expect, it } from 'vitest';
import type { ContratMOE } from '../../types';
import { A_COMPLETER, conventionsDuContrat } from '../conventionsMoe';
import { devinerPiece, nomDocumentPiece } from '../piecesMarche';

const contrat = (extra: Partial<ContratMOE> = {}): ContratMOE => ({
  id: 'k', type_contrat: 'construction_neuve', type_moa: 'prive', status: 'Brouillon', mode_honoraires: 'forfait',
  montant_honoraires: 10000, client_name: 'Client A', intitule_projet: 'Maison',
  missions_list: [{ id: 'aps', name: 'APS', pct: 100, incluse: true, part_agence: 70 }],
  cotraitants: [{ id: 'ct', contact_id: 'c1', contact_name: 'BET', specialty: 'Structure', fee_pct: 30, montant_honoraires: 3000, parts_missions: { aps: 30 } }],
  sous_traitants: [{ id: 'st', contact_name: 'Métreur', specialty: 'Économie', montant: 1000, payeur: 'agence' }],
  ...extra,
});
const ctx = { settings: { agencyName: 'Agence Test' }, identites: new Map([['c1', { titre: 'BET Structure', siret: '123' }]]) };
const texte = (v: unknown) => JSON.stringify(v);

describe('conventionsDuContrat', () => {
  it('annexe une convention de cotraitance et une par sous-traitant', () => {
    const [co, st] = conventionsDuContrat(contrat(), ctx);
    expect([co.type, st.type]).toEqual(['cotraitance', 'sous_traitance']);
    expect(co.parties.map(p => p.nom)).toEqual(['Agence Test', 'BET Structure']);
    const tableau = co.articles.find(a => a.tableau)!.tableau!;
    expect(tableau.lignes).toEqual([['APS', '70 %', '30 %']]);
    expect(tableau.total).toEqual(['Montant HT', '7 000,00 €', '3 000,00 €']);
    expect(texte(st)).toContain('1 000,00 € HT');
    expect(texte(st)).toContain('article 14');
  });

  it('n\'annexe rien sans équipe, ni une convention décochée', () => {
    expect(conventionsDuContrat(contrat({ cotraitants: [], sous_traitants: [] }), ctx)).toEqual([]);
    expect(conventionsDuContrat(contrat({ conventions: { cotraitance: false } }), ctx).map(c => c.type)).toEqual(['sous_traitance']);
  });

  it('imprime « à compléter » plutôt qu\'une répartition à 0 % quand les parts sont inconnues', () => {
    const c = contrat();
    c.cotraitants = [{ id: 'ct', contact_name: 'BET', fee_pct: 0 }];
    c.missions_list = [{ id: 'aps', name: 'APS', pct: 100, incluse: true }];
    const tableau = conventionsDuContrat(c, ctx)[0].articles.find(a => a.tableau)!.tableau!;
    expect(tableau.lignes[0]).toEqual(['APS', A_COMPLETER, A_COMPLETER]);
  });

  it('suit la forme du groupement, le mandataire, le payeur et le marché public', () => {
    const c = contrat({ conventions: { forme: 'solidaire' } });
    c.cotraitants![0].mandataire = true;
    c.sous_traitants![0].payeur = 'ct';
    const [co, st] = conventionsDuContrat(c, ctx);
    expect(texte(co)).toContain('groupement est solidaire');
    expect(texte(co)).toContain('BET est mandataire');
    expect(st.parties[0].nom).toBe('BET Structure');
    expect(texte(conventionsDuContrat(contrat({ type_moa: 'public' }), ctx)[1])).toContain('payé directement');
  });

  it('n\'emploie jamais de tiret cadratin', () => {
    expect(texte(conventionsDuContrat(contrat(), ctx))).not.toContain('\u2014');
  });
});

describe('pièces d\'un marché signé', () => {
  it('devine le type du nom de fichier et préfixe le nom du document', () => {
    expect(['AE_signé.pdf', "Acte d'engagement.pdf", 'CCAP v2.pdf', '02-cctp.pdf', 'planning.pdf', 'aeration.pdf'].map(devinerPiece))
      .toEqual(['acte_engagement', 'acte_engagement', 'ccap', 'cctp', 'autre', 'autre']);
    expect(nomDocumentPiece('scan.pdf', 'ccap')).toBe('CCAP - scan.pdf');
    expect(nomDocumentPiece('CCAP.pdf', 'ccap')).toBe('CCAP.pdf');
  });
});
