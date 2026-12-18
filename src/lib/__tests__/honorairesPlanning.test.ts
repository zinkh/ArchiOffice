import { describe, expect, it } from 'vitest';
import { agregerParMois, estEnRetard, lireFeuilleHonoraires, totauxParAffaire, type Grille } from '../honorairesPlanning';

/** Reproduit la disposition du classeur : mois en colonnes E, G, I... (indices 4, 6, 8...), 24 colonnes par année. */
function ligne(cellules: Record<number, string | number>): Grille[number] {
  const l: Grille[number] = Array(80).fill(null);
  for (const [c, v] of Object.entries(cellules)) l[Number(c)] = v;
  return l;
}

const grille: Grille = [
  ligne({ 0: '17011 - GS Jean Macé Vandoeuvre', 4: 2019, 28: 2020 }),
  ligne({ 4: 'Jan', 6: 'Fev', 8: 'Mar' }),
  ligne({ 0: 'DIAG', 2: 1622.4, 3: 3131.95 }),
  ligne({ 0: 'Montant HT', 3: 38450.33 }),
  ligne({ 0: 'Euro', 8: 3160, 12: 664, 28: 2936, 30: 1409.5, 70: 500 }),
  ligne({ 0: 'Facturée', 6: 'F3', 28: 'F7' }),
  ligne({ 0: 'Payée', 8: 'P3' }),
  ligne({ 0: "Notes d'honoraires n°", 8: 3 }),
  ligne({ 0: 'Buvette - Stade' , 4: 'SOLDÉ' }),
  ligne({ 0: '18001 - URPS Dentistes', 4: 2019 }),
  ligne({ 0: 'Euro', 16: 3000 }),
];

describe('lireFeuilleHonoraires', () => {
  const affaires = lireFeuilleHonoraires('Planning', grille);

  it('lit une affaire par bloc, avec son code et son nom', () => {
    expect(affaires.map(a => [a.code, a.nom])).toEqual([['17011', 'GS Jean Macé Vandoeuvre'], ['18001', 'URPS Dentistes']]);
  });

  it('place chaque montant dans le bon mois selon l\'année de sa colonne', () => {
    const e = affaires[0].echeances;
    expect(e.map(x => [x.date, x.montant])).toEqual([
      ['2019-03-01', 3160], ['2019-05-01', 664], ['2020-01-01', 2936], ['2020-02-01', 1409.5],
    ]);
  });

  it('déduit le statut : payée, facturée à la même colonne, sinon prévue', () => {
    const [mars, mai, janv, fev] = affaires[0].echeances;
    expect([mars.statut, mars.note]).toEqual(['paye', '3']);
    expect(mai.statut).toBe('prevu');
    expect([janv.statut, janv.note]).toEqual(['facture', '7']);
    expect(fev.statut).toBe('prevu');
  });

  it('ignore une colonne au-delà des douze mois (colonne de total)', () => {
    expect(affaires[0].echeances.some(x => x.montant === 500)).toBe(false);
  });
});

describe('synthèse', () => {
  const ech = [
    { project_id: 'a', date_prevue: '2026-01-01', montant_ht: 1000, statut: 'paye' as const },
    { project_id: 'a', date_prevue: '2026-03-01', montant_ht: 500, statut: 'prevu' as const },
    { project_id: 'b', date_prevue: '2026-03-01', montant_ht: 250.5, statut: 'facture' as const },
  ];
  it('agrège par mois, mois vides compris, avec cumul', () => {
    const m = agregerParMois(ech, '2026-01', '2026-04');
    expect(m.map(x => x.mois)).toEqual(['2026-01', '2026-02', '2026-03', '2026-04']);
    expect(m[2]).toMatchObject({ prevu: 500, facture: 250.5, total: 750.5, cumul: 1750.5 });
    expect(m[1].total).toBe(0);
  });
  it('totalise par affaire', () => {
    expect(totauxParAffaire(ech)[0]).toMatchObject({ project_id: 'a', total: 1500, paye: 1000, prevu: 500 });
  });
  it('signale le retard d\'une échéance non payée dont le mois est passé', () => {
    expect(estEnRetard(ech[1], '2026-04-10')).toBe(true);
    expect(estEnRetard(ech[1], '2026-03-31')).toBe(false);
    expect(estEnRetard(ech[0], '2026-12-01')).toBe(false);
  });
});
