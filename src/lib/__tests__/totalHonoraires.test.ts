import { describe, expect, it, vi } from 'vitest';
import type { Proposal } from '../../types';
import { contratFieldsFromProposal } from '../contratFromProposal';
import { mapProposalToPdfData } from '../proposalExport';
import {
  ajusterBase, appliquerGuidePhases, avecTotauxHonoraires, honorairesAEnregistrer, honorairesDuContrat, MONTANTS_BRUTS, totalHonoraires,
} from '../totalHonoraires';

// L'enregistrement automatique charge le client Supabase, qui exige l'environnement du navigateur.
vi.mock('../autoSaveDocument', () => ({ autoSaveDocument: vi.fn() }));

const base = (id: string, amount: number | undefined, default_pct?: number, tranche_id?: string) =>
  ({ id, name: id, category: 'Mission base' as const, percentages: { architect: 100 }, amount, default_pct, tranche_id });
const forfait = (id: string, amount: number | undefined, tranche_id?: string) =>
  ({ id, name: id, category: 'Missions complémentaires' as const, percentages: { architect: 100 }, amount, tranche_id });
const json = (missions: unknown[], reste = {}) => JSON.stringify({ missions, ...reste });

const PCT: Array<[string, number]> = [['esquisse', 5], ['aps', 15], ['apd', 20], ['projet', 25], ['act', 10], ['visa', 5], ['det', 15], ['aor', 5]];
const missionsBase = PCT.map(([id, p]) => base(id, Math.round(10368 * p) / 100, p, p <= 20 && id !== 'visa' && id !== 'aor' && id !== 'det' ? 'tf' : 'tc'));
const TRANCHES = { tranches: [{ id: 'tf', label: 'Tranche ferme', type: 'ferme' }, { id: 'tc', label: 'Tranche conditionnelle', type: 'conditionnelle' }] };

/** DEVIS-2026-011 tel qu'enregistré : le montant ne porte que la base au pourcentage. */
const DEVIS_011 = {
  id: 'p11', reference: 'DEVIS-2026-011', title: 'Devis', vat_rate: 20, amount: 10368, fee_gross: 10368,
  fee_distribution: json([...missionsBase, forfait('diagnostic', 4500, 'tf'), forfait('opc', 2500, 'tc'), base('Nouvelle mission de base', undefined, undefined, 'tf')], TRANCHES),
} as unknown as Proposal;
const ligne = (t: ReturnType<typeof totalHonoraires>) => [t.netHT, t.tva, t.ttc];

describe('totalHonoraires', () => {
  it('additionne les missions au pourcentage et les forfaits (DEVIS-2026-011)', () => {
    const t = totalHonoraires(DEVIS_011);
    expect(ligne(t)).toEqual([17368, 3473.6, 20841.6]);
    expect([t.base, t.forfaits, t.coherent]).toEqual([10368, 7000, true]);
    expect(t.ferme + t.conditionnel).toBeCloseTo(17368, 2);
  });

  it('ne change rien à un devis uniquement au pourcentage', () => {
    expect(ligne(totalHonoraires({ ...DEVIS_011, fee_distribution: json(missionsBase) }))).toEqual([10368, 2073.6, 12441.6]);
  });

  it('applique la remise une seule fois, sur toutes les missions', () => {
    const remise = { ...DEVIS_011, discount_mode: 'percent' as const, discount_value: 5 };
    const t = totalHonoraires(remise);
    expect(t.remise).toBe(868.4);
    expect(ligne(t)).toEqual([16499.6, 3299.92, 19799.52]);
    const une = avecTotauxHonoraires(remise);
    expect(avecTotauxHonoraires(une)).toEqual(une);
    expect(totalHonoraires(une).netHT).toBe(16499.6);
  });

  it('compte 0 pour un montant absent, nul ou illisible, sans NaN', () => {
    const t = totalHonoraires({ amount: 1000, fee_gross: 1000, fee_distribution: json([base('a', 1000), forfait('b', undefined), forfait('c', null as never), forfait('d', 'x' as never)]) });
    expect(ligne(t)).toEqual([1000, 200, 1200]);
  });

  it('garde le montant d’une proposition sans répartition', () => {
    for (const fee_distribution of [undefined, null, '', '{}', 'illisible']) {
      expect(ligne(totalHonoraires({ amount: 4200, vat_rate: 20, fee_distribution }))).toEqual([4200, 840, 5040]);
    }
  });

  it('garde le total des devis remisés de l’ancien format (missions enregistrées nettes)', () => {
    const cas = [
      { fee_gross: 6675, discount_mode: 'percent', discount_value: 50, amount: 3337.5, missions: [base('a', 1337.5), base('b', 2000)] },
      { fee_gross: 8300, discount_mode: 'amount', discount_value: 300, fee_rounding: 'hundred', amount: 8000, missions: [base('a', 3000), base('b', 5000)] },
      { fee_gross: 3276, discount_mode: 'percent', discount_value: 25, amount: 2457, missions: [base('a', 819), base('b', 1638)] },
      { fee_gross: 1944, discount_mode: 'percent', discount_value: 10, amount: 1749.6, missions: [base('a', 874.8), base('b', 874.81)] },
    ];
    for (const { missions, ...doc } of cas) {
      const t = totalHonoraires({ ...doc, fee_distribution: json(missions) });
      expect(t.netHT).toBe(doc.amount);
      expect(t.brut).toBe(doc.fee_gross);
    }
  });

  it('signale des tranches qui ne font pas le total', () => {
    const t = totalHonoraires({ fee_distribution: json([base('a', 100, 1, 'x')], { tranches: [{ id: 'x', label: 'X', type: 'inconnue' }] }) });
    expect(t.coherent).toBe(false);
  });
});

describe('missions de base', () => {
  it('un forfait ajouté ne change pas les missions au pourcentage', () => {
    const avant = avecTotauxHonoraires({ ...DEVIS_011, fee_distribution: json(missionsBase) });
    const d = JSON.parse(avant.fee_distribution!);
    const ecrit = honorairesAEnregistrer(avant, { fee_distribution: JSON.stringify({ ...d, missions: [...d.missions, forfait('opc', 2500)] }) });
    expect(ecrit).toMatchObject({ amount: 12868, fee_gross: 10368 });
    expect(JSON.parse(ecrit.fee_distribution!).missions.slice(0, 8)).toEqual(d.missions);
  });

  it('solde l’écart de centimes sur la dernière mission de base', () => {
    const r = ajusterBase([base('a', 0, 33.33), base('b', 0, 33.33), base('c', 0, 33.34), forfait('f', 50)], 100.01, 2);
    expect(r.slice(0, 3).reduce((s, m) => s + m.amount! * 100, 0)).toBeCloseTo(10001);
    expect(r[3].amount).toBe(50);
  });

  it('applique le guide des phases sans toucher aux autres missions', () => {
    const r = appliquerGuidePhases([base('a', 0), base('b', 0), forfait('f', 50)], [{ id: 'a', pct: 40 }, { id: 'b', pct: 60 }], 1000, 2);
    expect(r.map(m => m.amount)).toEqual([400, 600, 50]);
  });

  it('un total imposé seul est absorbé par la base, jamais par les forfaits', () => {
    const doc = { ...DEVIS_011 };
    const ecrit = honorairesAEnregistrer(doc, { amount: 27000 });
    expect(ecrit).toMatchObject({ amount: 27000, fee_gross: 20000 });
    expect(honorairesAEnregistrer(doc, { title: 'x' } as never)).toEqual({});
  });
});

describe('même total à l’écran, dans le PDF et au contrat', () => {
  it('le PDF imprime le total de l’écran et masque les missions vides', () => {
    for (const doc of [DEVIS_011, { ...DEVIS_011, discount_mode: 'percent', discount_value: 5 } as Proposal]) {
      const t = totalHonoraires(doc);
      const pdf = mapProposalToPdfData(doc, {});
      expect([pdf.montantHonorairesHT, pdf.montantTVA, pdf.montantTTC]).toEqual(ligne(t));
      expect(pdf.totauxTranches!.ferme + pdf.totauxTranches!.conditionnel).toBeCloseTo(pdf.montantHonorairesBrut, 2);
      expect(pdf.honorairesCoherents).toBe(true);
      expect(pdf.missions.map(m => m.designation)).not.toContain('Nouvelle mission de base');
    }
  });

  it('le PDF est bloqué quand les tranches ne font pas le total', () => {
    const doc = { ...DEVIS_011, fee_distribution: json([base('a', 100, 1, 'x')], { tranches: [{ id: 'x', label: 'X', type: 'inconnue' }] }) } as Proposal;
    expect(mapProposalToPdfData(doc, {}).honorairesCoherents).toBe(false);
  });

  it('le contrat garde le montant de chaque mission : ses parts font 100 % du total', () => {
    const c = contratFieldsFromProposal(DEVIS_011);
    expect(c.montant_honoraires).toBe(17368);
    expect(c.missions_list!.reduce((s, m) => s + m.pct!, 0)).toBeCloseTo(100);
    expect(17368 * c.missions_list!.find(m => m.id === 'esquisse')!.pct! / 100).toBeCloseTo(518.4);
  });

  it('au contrat de la tranche ferme seule, la remise est au prorata', () => {
    const d = JSON.parse(DEVIS_011.fee_distribution!);
    const doc = { ...DEVIS_011, discount_mode: 'percent', discount_value: 10, fee_distribution: JSON.stringify({ ...d, contrat_tranches: 'ferme' }) } as Proposal;
    const t = totalHonoraires(doc);
    expect(honorairesDuContrat(doc)).toMatchObject({ montant: Math.round(t.ferme * 90) / 100, coefficient: 0.9 });
  });

  it('marque la répartition normalisée', () => {
    expect(JSON.parse(avecTotauxHonoraires(DEVIS_011).fee_distribution!).montants).toBe(MONTANTS_BRUTS);
  });
});
