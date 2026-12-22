import { describe, it, expect } from 'vitest';
import { limiterDocument, porteeParDefaut, PORTEE_ENTREPRISE, PORTEE_TOUS } from '../porteeImport';
import { rapprocher, type DocumentAvecArticles, type LigneImportee } from '../bpuImport';
import { postesDepuisLignes } from '../postesAjoutes';

const art = (id: string, numero: string, designation: string) => ({
  id, numero, designation, unite: 'U', quantite: 1, prixUnitaire: 100, prixTotal: 100, type: 'ouvrage' as const,
});
const lot = (id: string, numero: string, projectLotId: string | undefined, lignes: ReturnType<typeof art>[]) => ({
  id, numero, titre: `Titre ${numero}`, projectLotId, sousTotal: lignes.length * 100,
  chapitres: [{ id: `c-${id}`, numero: `${numero}.1`, titre: 'Chapitre', lignes }],
});
const doc = {
  id: 'd', version: '1', totalHT: 500,
  lots: [
    lot('d01', '01', 'p01', [art('a1', '1.1.1', 'Études techniques'), art('a2', '1.1.4', 'Installation de chantier')]),
    lot('d04', '04', 'p04', [art('b1', '4.12.5', 'Bardage bois')]),
    lot('d10', '10', 'p10', [art('e1', '10.1.1', 'Tableau général'), art('e2', '10.1.2', 'Départ dédié pompe à chaleur')]),
  ],
} as unknown as DocumentAvecArticles;

const ligne = (numero: string, designation: string, prixUnitaire: number | null = 50): LigneImportee => ({
  feuille: 'F', rowIndex: 1, ref: '', numero, designation, unite: 'U', quantite: 1, prixUnitaire,
});
const importer = (lignes: LigneImportee[], portee: string, lotsEntreprise: string[] = []) => {
  const limite = limiterDocument(doc, portee, lotsEntreprise);
  return rapprocher(lignes, limite, doc.lots.filter(l => !limite.lots.includes(l)));
};

describe('porteeParDefaut', () => {
  it('retient le lot d’où part l’import, même si l’entreprise en a plusieurs', () => {
    expect(porteeParDefaut(doc.lots, { lotProjetId: 'p10', lotsEntreprise: ['p01', 'p10'] })).toBe('d10');
  });
  it('se replie sur le ou les lots de l’entreprise', () => {
    expect(porteeParDefaut(doc.lots, { lotsEntreprise: ['p10'] })).toBe('d10');
    expect(porteeParDefaut(doc.lots, { lotsEntreprise: ['p01', 'p10'] })).toBe(PORTEE_ENTREPRISE);
  });
  it('garde tout le document quand aucun lot n’est rattaché', () => {
    expect(porteeParDefaut(doc.lots, { lotProjetId: 'inconnu', lotsEntreprise: [] })).toBe(PORTEE_TOUS);
  });
});

describe('limiterDocument', () => {
  it('ne garde que le lot choisi et son estimation, sans toucher au document', () => {
    const limite = limiterDocument(doc, 'd10');
    expect(limite.lots.map(l => l.id)).toEqual(['d10']);
    expect(limite.totalHT).toBe(200);
    expect(doc.lots).toHaveLength(3);
  });
  it('garde les lots de l’entreprise', () => {
    expect(limiterDocument(doc, PORTEE_ENTREPRISE, ['p01', 'p10']).lots.map(l => l.id)).toEqual(['d01', 'd10']);
  });
  it('rend le document entier pour « tous les lots »', () => {
    expect(limiterDocument(doc, PORTEE_TOUS)).toBe(doc);
  });
});

describe('rapprochement limité au lot', () => {
  it('ne rattache plus un prix à l’article de même numéro d’un autre lot', () => {
    const lignes = [ligne('4.12.5', 'Départ dédié pompe à chaleur')];
    expect(importer(lignes, PORTEE_TOUS).rapprochements[0].articleId).toBe('b1');
    expect(importer(lignes, 'd10').rapprochements[0].articleId).toBe('e2');
  });

  it('ne compte comme non chiffrés que les articles du lot', () => {
    expect(importer([ligne('10.1.1', 'Tableau général')], 'd10').nonChiffres.map(a => a.id)).toEqual(['e2']);
  });

  it('met de côté les lignes d’un autre lot au lieu de les proposer en postes', () => {
    const r = importer([ligne('1.1.1', 'Études techniques'), ligne('10.1.1', 'Tableau général')], 'd10');
    expect(r.horsPortee.map(l => l.numero)).toEqual(['1.1.1']);
    expect(r.nonAppariees).toEqual([]);
    expect(r.rapprochements.map(x => x.articleId)).toEqual(['e1']);
  });

  it('garde à rattacher une ligne dont seul le numéro existe dans un autre lot', () => {
    const r = importer([ligne('4.12.5', 'Moins-value suppression de postes')], 'd10');
    expect(r.horsPortee).toEqual([]);
    expect(r.nonAppariees).toHaveLength(1);
  });

  it('crée le poste dans le lot de l’offre, quel que soit son numéro', () => {
    const [poste] = postesDepuisLignes([ligne('4.12.8', 'Moins-value')], limiterDocument(doc, 'd10').lots);
    expect(poste.lotId).toBe('d10');
  });
});
