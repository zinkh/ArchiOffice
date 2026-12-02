import { describe, expect, it } from 'vitest';
import { grouperParLot, lotDeLaPiece, lotDuNomDeFichier } from '../depotsParLot';
import { articlesRattachables } from '../articlesRattachables';

const lots = [
  { id: 'l1', lot_number: '01', lot_title: 'GROS-OEUVRE - VRD' },
  { id: 'l7', lot_number: '07', lot_title: 'PEINTURE' },
  { id: 'l8', lot_number: '08', lot_title: 'REVETEMENTS DE SOLS-SOUPLES' },
];

describe('lot annoncé par le nom du fichier', () => {
  it('lit « Lot 8 » et « lot_08 »', () => {
    expect(lotDuNomDeFichier('Offre Lot 8 signée.pdf', lots)?.id).toBe('l8');
    expect(lotDuNomDeFichier('lot_07_DPGF.xlsx', lots)?.id).toBe('l7');
  });
  it('lit le nom de bordereau « 2419_DPGF_08-REVETEMENTS-DE-SOLS-SOUPLES-A.xlsx »', () => {
    expect(lotDuNomDeFichier('2419_DPGF_08-REVETEMENTS-DE-SOLS-SOUPLES-A.xlsx', lots)?.id).toBe('l8');
  });
  it('lit le titre du lot en toutes lettres', () => {
    expect(lotDuNomDeFichier('Devis peinture interieure.pdf', lots)?.id).toBe('l7');
  });
  it('ne devine pas : numéro inconnu ou deux lots annoncés', () => {
    expect(lotDuNomDeFichier('Lot 99.pdf', lots)).toBeNull();
    expect(lotDuNomDeFichier('Lot 7 et lot 8.pdf', lots)).toBeNull();
    expect(lotDuNomDeFichier('devis.pdf', lots)).toBeNull();
  });
});

describe('lot de la pièce', () => {
  it('le lot déclaré l’emporte, puis le nom, puis l’unique lot de l’entreprise', () => {
    expect(lotDeLaPiece({ lot_id: 'l1', nom: 'Lot 8.pdf' }, lots)).toEqual({ lotId: 'l1', origine: 'declare' });
    expect(lotDeLaPiece({ nom: 'Lot 8.pdf', lots_ids: ['l1'] }, lots)).toEqual({ lotId: 'l8', origine: 'nom_fichier' });
    expect(lotDeLaPiece({ nom: 'devis.pdf', lots_ids: ['l7'] }, lots)).toEqual({ lotId: 'l7', origine: 'entreprise' });
    expect(lotDeLaPiece({ nom: 'devis.pdf', lots_ids: ['l1', 'l7'] }, lots)).toEqual({ lotId: null, origine: 'aucune' });
  });
  it('groupe dans l’ordre des lots, « non précisé » en dernier', () => {
    const g = grouperParLot(
      [{ n: 'a', nom: 'x.pdf' }, { n: 'b', nom: 'Lot 7.pdf' }, { n: 'c', nom: 'lot 1.pdf' }],
      lots, p => ({ nom: p.nom }),
    );
    expect(g.map(x => x.lotId)).toEqual(['l1', 'l7', null]);
  });
});

describe('postes proposés au rattachement d’un bordereau', () => {
  const ouvrage = (id: string, extra: object = {}) => ({ id, numero: id, designation: `Poste ${id}`, type: 'ouvrage', ...extra });
  const dpgfLots: any[] = [
    { id: 'd1', numero: '01', titre: 'VRD', projectLotId: 'l1', sousTotal: 0, chapitres: [{ id: 'c1', numero: '1', titre: 'A', lignes: [ouvrage('1.1'), ouvrage('1.2', { cctpOnly: true }), { ...ouvrage('1.3'), type: 'titre', children: [ouvrage('1.3.1'), ouvrage('1.3.2', { cctpOnly: true })] }] }, { id: 'c2', numero: '2', titre: 'B', cctpOnly: true, lignes: [ouvrage('2.1')] }] },
    { id: 'd8', numero: '08', titre: 'Sols', projectLotId: 'l8', sousTotal: 0, chapitres: [{ id: 'c8', numero: '1', titre: 'S', lignes: [ouvrage('8.1')] }] },
  ];

  it('restreint au lot visé et écarte les postes « CCTP seul »', () => {
    expect(articlesRattachables(dpgfLots, ['l1']).map(a => a.id)).toEqual(['1.1', '1.3.1']);
    expect(articlesRattachables(dpgfLots, ['l8']).map(a => a.id)).toEqual(['8.1']);
  });
  it('sans lot visé ou lot inconnu, garde tous les lots mais jamais les « CCTP seul »', () => {
    expect(articlesRattachables(dpgfLots).map(a => a.id)).toEqual(['1.1', '1.3.1', '8.1']);
    expect(articlesRattachables(dpgfLots, ['zzz']).map(a => a.id)).toEqual(['1.1', '1.3.1', '8.1']);
  });
});
