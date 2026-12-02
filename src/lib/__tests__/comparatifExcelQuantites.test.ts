import { describe, expect, it, vi } from 'vitest';
import { Workbook } from 'exceljs';

const { saveAsMock } = vi.hoisted(() => ({ saveAsMock: vi.fn() }));
vi.mock('file-saver', () => ({ saveAs: saveAsMock }));

import { generateComparatifExcel, lirePrixUnitaire } from '../actAnalysisExport';
import { versComparatif } from '../bpuToAct';
import type { Lot, OffreDocument } from '../../types/dpgf';

const art = (id: string, numero: string, designation: string, q: number, pu: number) => ({
  id, numero, designation, unite: 'm²', quantite: q, prixUnitaire: pu, prixTotal: q * pu, type: 'ouvrage' as const,
});
const lot = (): Lot => ({
  id: 'lot1', numero: '02', titre: 'Gros œuvre', sousTotal: 0, projectLotId: 'pl2',
  chapitres: [{ id: 'c1', numero: '2.1', titre: 'Fondations', lignes: [art('a1', '2.1.1', 'Terrassement', 100, 20), art('a2', '2.1.2', 'Béton', 10, 100)] }],
});
const offre = (id: string, entrepriseId: string, prix: Record<string, number | null>, extra: Partial<OffreDocument> = {}): OffreDocument => ({
  id, entrepriseId, entrepriseNom: `Ent ${entrepriseId}`, dateReception: '2026-02-01', fichierNom: 'offre.xlsx',
  importedAt: '2026-02-01T10:00:00Z', documentVersion: '1', prix, anomalies: [], statut: 'validee', ...extra,
});

const lots = [{ id: 'pl2', lot_number: '02', lot_title: 'Gros œuvre' }] as any;
const entreprises = [{ id: 'e1', nom: 'Dupont' }, { id: 'e2', nom: 'Martin' }];

async function exporter(offres: OffreDocument[], base: 'moe' | 'entreprise') {
  saveAsMock.mockClear();
  const comparatif = versComparatif([lot()], offres, base).comparatif;
  await generateComparatifExcel(lots, {
    entreprises, criteres: [], attributions: [], base_quantites: base, comparatif,
    offres: [
      { lot_id: 'pl2', entreprise_id: 'e1', montant_base: 3000, note_technique: 0, conforme: true },
      { lot_id: 'pl2', entreprise_id: 'e2', montant_base: base === 'moe' ? 3100 : 2720, note_technique: 0, conforme: true },
    ],
  } as any, 'Villa Martin', {} as any);
  const [blob] = saveAsMock.mock.calls[0];
  const wb = new Workbook();
  await wb.xlsx.load(await (blob as Blob).arrayBuffer());
  return wb;
}
const lignes = (wb: Workbook, feuille: string) => {
  const ws = wb.getWorksheet(feuille)!;
  const out: unknown[][] = [];
  ws.eachRow(r => { out.push((r.values as unknown[]).slice(1).map(v => (v && typeof v === 'object' && 'result' in (v as any) ? (v as any).result : v))); });
  return out;
};

const avecEcarts = [
  offre('o1', 'e1', { a1: 20, a2: 100 }),
  offre('o2', 'e2', { a1: 19, a2: 100 }, { quantites: { a1: 80, a2: 12 }, quantitesAcceptees: ['a2'] }),
];

describe('export Excel du comparatif et quantités des entreprises', () => {
  it('ajoute la feuille « Quantités modifiées » avec l\'effet en euros, et le dit dans le sous-titre', async () => {
    const wb = await exporter(avecEcarts, 'moe');
    expect(wb.worksheets.map(w => w.name)).toContain('Quantités modifiées');
    const l = lignes(wb, 'Quantités modifiées').map(r => r.join('|'));
    expect(l.some(x => x.includes('Martin') && x.includes('Terrassement') && x.includes('100|80|-20|19|-380') && x.endsWith('Non'))).toBe(true);
    expect(l.some(x => x.includes('Martin') && x.includes('Béton') && x.includes('10|12|2|100|200') && x.endsWith('Oui'))).toBe(true);
    expect(l.some(x => x.includes('jamais modifié'))).toBe(true);
    const recap = lignes(wb, 'Récapitulatif').flat().join(' ');
    expect(recap).toContain('Quantités du maître d\'œuvre');
  });

  it('un onglet par lot, avec les seules entreprises ayant remis une offre', async () => {
    const wb = await exporter(avecEcarts, 'entreprise');
    const noms = wb.worksheets.map(w => w.name);
    expect(noms[0]).toBe('Récapitulatif');
    expect(noms).toContain('Lot 02 - Gros œuvre');
    expect(lignes(wb, 'Récapitulatif').flat().join(' ')).toContain('Quantités de chaque entreprise');
  });

  it('une entreprise sans offre sur le lot n\'a pas de colonne', async () => {
    saveAsMock.mockClear();
    const comparatif = versComparatif([lot()], [offre('o1', 'e1', { a1: 20, a2: 100 })], 'moe').comparatif;
    await generateComparatifExcel(lots, {
      entreprises, criteres: [], attributions: [], comparatif,
      offres: [{ lot_id: 'pl2', entreprise_id: 'e1', montant_base: 3000, note_technique: 0, conforme: true }],
    } as any, 'Villa Test', {} as any);
    const wb = new Workbook();
    await wb.xlsx.load(await (saveAsMock.mock.calls[0][0] as Blob).arrayBuffer());
    const tout = lignes(wb, 'Lot 02 - Gros œuvre').flat().join(' ');
    expect(tout).toContain('Dupont');
    expect(tout).not.toContain('Martin');
    expect(lignes(wb, 'Récapitulatif').flat().join(' ')).not.toContain('Martin');
  });

  it('sans quantité modifiée, le classeur est celui d\'avant : ni feuille en plus, ni colonnes en plus', async () => {
    const wb = await exporter([offre('o1', 'e1', { a1: 20, a2: 100 }), offre('o2', 'e2', { a1: 19, a2: 100 })], 'moe');
    expect(wb.worksheets.map(w => w.name)).toEqual(['Récapitulatif', 'Lot 02 - Gros œuvre']);
    expect(lignes(wb, 'Récapitulatif').flat().join(' ')).not.toContain('Base de comparaison');
  });
});

describe('code couleur des prix unitaires du comparatif', () => {
  const article = (prix: Record<string, number>, extra = {}) =>
    ({ code: '1', titre: 'Poste', quantite: 10, estimatif: 1000, prix, ...extra }) as any;

  it('signale un P.U. anormalement haut, bas, normal ou manquant', () => {
    const a = article({ h: 1300, b: 700, n: 1050 });
    expect(lirePrixUnitaire(a, 'h').code).toBe('haut');
    expect(lirePrixUnitaire(a, 'b').code).toBe('bas');
    expect(lirePrixUnitaire(a, 'n').code).toBeUndefined();
    expect(lirePrixUnitaire(a, 'x')).toMatchObject({ code: 'manquant', prixUnitaire: null });
    expect(lirePrixUnitaire(a, 'h').prixUnitaire).toBe(130);
  });

  it('prend le P.U. et la quantité de l\'entreprise quand elle a changé la quantité', () => {
    const a = article({ e: 1140 }, { ecartsQuantites: { e: { quantite: 12, acceptee: false, prixUnitaire: 95 } } });
    expect(lirePrixUnitaire(a, 'e')).toMatchObject({ quantite: 12, prixUnitaire: 95 });
  });

  it('colore les cellules et ajoute la légende dans l\'onglet du lot', async () => {
    const wb = await exporter([offre('o1', 'e1', { a1: 20, a2: 100 }), offre('o2', 'e2', { a1: 40, a2: 100 }, { quantites: { a1: 80 } })], 'moe');
    const ws = wb.getWorksheet('Lot 02 - Gros œuvre')!;
    const fonds = new Set<string>();
    ws.eachRow(r => r.eachCell(c => { const f: any = c.fill; if (f?.fgColor?.argb) fonds.add(f.fgColor.argb); }));
    expect(fonds.has('FFFFC7CE')).toBe(true); // P.U. haut (40 contre 20 estimé)
    expect(fonds.has('FFBDD7EE')).toBe(true); // quantité modifiée
    expect(lignes(wb, 'Lot 02 - Gros œuvre').flat().join(' ')).toContain('Légende');
  });
});
