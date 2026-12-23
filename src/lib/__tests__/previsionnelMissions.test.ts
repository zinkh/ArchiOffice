import { describe, expect, it } from 'vitest';
import { codeMission, contratDeReference, echeancesDesAffaires, previsionAffaire, type DonneesAffaire, type FactureLue } from '../previsionnelMissions';

const mission = (id: string, name: string, pct: number, extra = {}) => ({ id, name, pct, incluse: true, ...extra });
const jalon = (title: string, due_date: string, duration_days: number, extra = {}): any => ({ id: title, title, due_date, duration_days, dependencies: [], ...extra });
const CONTRAT = { missions_list: [mission('esquisse', 'Esquisse (ESQ)', 10), mission('aps', 'A.P.S.', 20), mission('det', 'D.E.T.', 70)] };
const JALONS = [jalon('Esquisse (ESQ)', '2027-01-01', 31), jalon('A.P.S.', '2027-02-10', 40), jalon('D.E.T.', '2027-04-01', 91)];
const affaire = (extra: Partial<DonneesAffaire> = {}): DonneesAffaire =>
  ({ project_id: 'p1', honoraires: 10000, contrat: CONTRAT, jalons: JALONS, factures: [], echeances: [], ...extra });
const facture = (extra: Partial<FactureLue>): FactureLue => ({ id: 'f', status: 'Sent', amount: 0, issue_date: '2027-01-20', ...extra });
const reglements = (d: DonneesAffaire) => Object.fromEntries(previsionAffaire(d).missions.map(m => [m.code, m.reglements.map(r => [r.mois, r.montant, r.statut])]));
const total = (d: DonneesAffaire) => Math.round(echeancesDesAffaires([previsionAffaire(d)]).reduce((s, e) => s + e.montant_ht, 0) * 100) / 100;

describe('previsionAffaire', () => {
  it('place les études en fin de mission et le DET à parts égales chaque mois, au centime près', () => {
    expect(reglements(affaire())).toEqual({
      ESQ: [['2027-01', 1000, 'prevu']],
      APS: [['2027-03', 2000, 'prevu']],
      DET: [['2027-04', 2333.33, 'prevu'], ['2027-05', 2333.33, 'prevu'], ['2027-06', 2333.34, 'prevu']],
    });
    expect(total(affaire())).toBe(10000);
  });

  it('suit le planning : décaler une mission décale son règlement et ceux qui en dépendent', () => {
    const jalons = [jalon('Esquisse (ESQ)', '2027-03-01', 31), { ...JALONS[1], dependencies: ['Esquisse (ESQ)'] }, JALONS[2]];
    const r = reglements(affaire({ jalons }));
    expect(r.ESQ[0][0]).toBe('2027-03');
    expect(r.APS[0][0]).toBe('2027-05');
  });

  it("n'attend que la part de l'agence sur chaque mission", () => {
    const contrat = { missions_list: [mission('esquisse', 'Esquisse (ESQ)', 10, { part_agence: 60 }), CONTRAT.missions_list[1]], cotraitants: [{ fee_pct: 25 }] };
    const r = reglements(affaire({ contrat }));
    expect([r.ESQ[0][1], r.APS[0][1]]).toEqual([600, 1500]);
  });

  it('remplace le prévu par le facturé et l’encaissé, sans changer le total', () => {
    const factures = [
      facture({ id: 'a', status: 'Paid', amount: 1000, phases: [{ phase_id: 'esquisse', montant_phase: 1000 }] }),
      facture({ id: 'b', amount: 3000, issue_date: '2027-04-30', phases: [{ phase_id: 'det', phase_name: 'DET', montant_phase: 3000 }] }),
      facture({ id: 'c', status: 'Draft', amount: 500 }),
    ];
    const r = reglements(affaire({ factures }));
    expect(r.ESQ).toEqual([['2027-01', 1000, 'paye']]);
    expect(r.DET).toEqual([['2027-04', 3000, 'facture'], ['2027-05', 1666.66, 'prevu'], ['2027-06', 2333.34, 'prevu']]);
    expect(total(affaire({ factures }))).toBe(10000);
  });

  it('impute une facture sans mission sur les premières missions, et garde l’excédent hors contrat', () => {
    expect(reglements(affaire({ factures: [facture({ amount: 1500 })] })).APS).toEqual([['2027-01', 500, 'facture'], ['2027-03', 1500, 'prevu']]);
    const trop = previsionAffaire(affaire({ factures: [facture({ amount: 10500 })] }));
    expect(trop.missions[trop.missions.length - 1]).toMatchObject({ id: 'hors-contrat', montant: 500 });
  });

  it('ignore une facture annulée et son avoir, déduit un avoir partiel de sa mission', () => {
    const phases = [{ phase_id: 'esquisse', montant_phase: 1000 }];
    const avoir = facture({ id: 'av', invoice_type: 'avoir', amount: -1000, corrects_invoice_id: 'a', phases: [] });
    expect(reglements(affaire({ factures: [facture({ id: 'a', status: 'Cancelled', amount: 1000, phases }), avoir] })).ESQ).toEqual([['2027-01', 1000, 'prevu']]);
    const partiel = affaire({ factures: [facture({ id: 'a', amount: 1000, phases }), { ...avoir, amount: -400 }] });
    expect(reglements(partiel).ESQ).toEqual([['2027-01', 600, 'facture'], ['2027-01', 400, 'prevu']]);
  });

  it('signale un planning non réglé (tous les jalons le même jour) et le sort du total, sans perdre le facturé', () => {
    const jalons = JALONS.map(j => ({ ...j, due_date: '2027-01-01', duration_days: 30 }));
    const d = affaire({ jalons, factures: [facture({ status: 'Paid', amount: 1000, phases: [{ phase_id: 'esquisse', montant_phase: 1 }] })] });
    expect(previsionAffaire(d).aCompleter).toEqual({ motif: 'planning', missions: ['APS', 'DET'], montant: 9000 });
    expect(total(d)).toBe(1000);
  });

  it('reconnaît un planning par défaut dont quelques dates ont bougé de peu, mais pas VISA et DET simultanés', () => {
    const jalons = JALONS.map((j, i) => ({ ...j, due_date: `2027-01-0${i + 1}T10:42:13.205Z`, duration_days: 30 }));
    expect(previsionAffaire(affaire({ jalons })).aCompleter?.motif).toBe('planning');
    const travaux = affaire({
      contrat: { missions_list: [mission('visa', 'Visa', 30), mission('det', 'DET', 70)] },
      jalons: [jalon('Visa', '2027-01-01', 59), jalon('DET', '2027-01-01', 59)],
    });
    expect(previsionAffaire(travaux).aCompleter).toBeNull();
  });

  it('signale seulement les missions absentes du planning, et une affaire sans répartition', () => {
    expect(previsionAffaire(affaire({ jalons: JALONS.slice(0, 2) })).aCompleter).toEqual({ motif: 'missions', missions: ['DET'], montant: 7000 });
    expect(previsionAffaire(affaire({ contrat: null })).aCompleter).toEqual({ motif: 'contrat', missions: [], montant: 10000 });
  });

  it("laisse l'échéancier saisi l'emporter sur le calcul", () => {
    const p = previsionAffaire(affaire({ echeances: [{ mission: 'APS', montant_ht: 750, date_prevue: '2027-09-01', statut: 'prevu' }] }));
    expect(p.source).toBe('saisie');
    expect(p.missions).toMatchObject([{ code: 'APS', montant: 750, reglements: [{ mois: '2027-09', montant: 750, statut: 'prevu' }] }]);
  });
});

describe('codeMission et contratDeReference', () => {
  it('reconnaît les libellés en usage', () => {
    expect([codeMission('apd', 'Avant-Projet (AVP)'), codeMission('projet', 'Projet'), codeMission('x', 'A.O.R.'), codeMission('uuid', 'Permis de Construire')])
      .toEqual(['AVP', 'PRO', 'AOR', 'Permis de Construire']);
  });
  it('préfère le contrat signé et écarte le résilié', () => {
    expect(contratDeReference([{ status: 'Brouillon' }, { status: 'Signé' }])?.status).toBe('Signé');
    expect(contratDeReference([{ status: 'Résilié' }])).toBeNull();
  });
});
