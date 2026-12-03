import { describe, expect, it } from 'vitest';
import {
  ageAu, calculerStage, estDateValide, gratificationHoraireMinimale, joursAvantFin, joursOuvresEntre,
  plafondHoraire, statutStage,
} from '../stagiaireGratification';

const codes = (r: ReturnType<typeof calculerStage>) => r.alertes.map(a => a.code);

describe('plafond horaire et taux', () => {
  it('connaît 2026 : 30 € de plafond, 4,50 € de gratification horaire minimale', () => {
    expect(plafondHoraire(2026)).toEqual({ annee: 2026, valeur: 30, estime: false });
    expect(gratificationHoraireMinimale(2026)).toBe(4.5);
  });

  it('connaît 2025 : 29 € de plafond, 4,35 €', () => {
    expect(gratificationHoraireMinimale(2025)).toBe(4.35);
  });

  it('reprend la dernière année connue pour une année future et le signale', () => {
    expect(plafondHoraire(2030)).toEqual({ annee: 2030, valeur: 30, estime: true });
  });

  it('applique le plafond imposé par le cabinet, sans le marquer estimé', () => {
    expect(plafondHoraire(2030, 31)).toEqual({ annee: 2030, valeur: 31, estime: false });
    expect(gratificationHoraireMinimale(2026, 31)).toBe(4.65);
  });

  it('ignore un plafond imposé nul ou négatif', () => {
    expect(plafondHoraire(2026, 0).valeur).toBe(30);
    expect(plafondHoraire(2026, -5).valeur).toBe(30);
  });
});

describe('dates et âge', () => {
  it('valide les dates AAAA-MM-JJ réelles seulement', () => {
    expect(estDateValide('2026-02-28')).toBe(true);
    expect(estDateValide('2026-02-30')).toBe(false);
    expect(estDateValide('28/02/2026')).toBe(false);
    expect(estDateValide(null)).toBe(false);
  });

  it("calcule l'âge révolu, la veille et le jour de l'anniversaire", () => {
    expect(ageAu('2008-06-01', '2026-05-31')).toBe(17);
    expect(ageAu('2008-06-01', '2026-06-01')).toBe(18);
    expect(ageAu(null, '2026-06-01')).toBeNull();
    expect(ageAu('nimporte', '2026-06-01')).toBeNull();
  });

  it('compte du lundi au vendredi, hors jours fériés', () => {
    // Semaine du 1er mai 2026 (vendredi férié) : 4 jours
    expect(joursOuvresEntre('2026-04-27', '2026-05-01')).toHaveLength(4);
    // Vendredi saint 2026 (3 avril) : férié seulement en Alsace-Moselle
    expect(joursOuvresEntre('2026-03-30', '2026-04-03', 'france')).toHaveLength(5);
    expect(joursOuvresEntre('2026-03-30', '2026-04-03', 'alsace_moselle')).toHaveLength(4);
  });

  it('rend une liste vide pour des dates illisibles ou inversées', () => {
    expect(joursOuvresEntre('2026-03-10', '2026-03-01')).toEqual([]);
    expect(joursOuvresEntre('xx', '2026-03-01')).toEqual([]);
  });
});

describe('seuil de 44 jours (2 mois)', () => {
  it('44 jours pile : pas de gratification due', () => {
    const r = calculerStage({ debut: '2026-09-01', fin: '2026-10-30' });
    expect(r.joursPresence).toBe(44);
    expect(r.heures).toBe(308);
    expect(r.gratificationDue).toBe(false);
    expect(r.minimumTotal).toBe(0);
  });

  it('45 jours : gratification due', () => {
    const r = calculerStage({ debut: '2026-09-01', fin: '2026-11-02' });
    expect(r.joursPresence).toBe(45);
    expect(r.gratificationDue).toBe(true);
  });

  it('une absence ramène un stage de 45 jours sous le seuil', () => {
    const r = calculerStage({ debut: '2026-09-01', fin: '2026-11-02', joursAbsence: 1 });
    expect(r.joursPresence).toBe(44);
    expect(r.gratificationDue).toBe(false);
  });

  it('un temps partiel atteint le seuil plus tard (28 h par semaine)', () => {
    // 45 jours x 5,6 h = 252 h : sous les 308 h, rien n'est dû
    const r = calculerStage({ debut: '2026-09-01', fin: '2026-11-02', heuresParSemaine: 28 });
    expect(r.heures).toBe(252);
    expect(r.gratificationDue).toBe(false);
  });
});

describe('montant minimum légal', () => {
  it('stage de 60 jours à 35 h en 2026 : 420 h x 4,50 € = 1 890 €', () => {
    const r = calculerStage({ debut: '2026-01-05', fin: '2026-03-27' });
    expect(r.joursPresence).toBe(60);
    expect(r.heures).toBe(420);
    expect(r.gratificationDue).toBe(true);
    expect(r.lignes.map(l => [l.mois, l.heures, l.minimum])).toEqual([
      ['2026-01', 140, 630], ['2026-02', 140, 630], ['2026-03', 140, 630],
    ]);
    expect(r.minimumTotal).toBe(1890);
  });

  it('mois plein à 35 h en 2026 : 151,67 h x 4,50 € = 682,50 €', () => {
    expect(calculerStage({ debut: '2026-01-05', fin: '2026-03-27' }).minimumMensuelPlein).toBe(682.5);
  });

  it("applique le plafond de chaque année quand le stage change d'année", () => {
    const r = calculerStage({ debut: '2025-12-01', fin: '2026-02-27' });
    expect(r.joursPresence).toBe(63);
    expect(r.lignes.map(l => [l.mois, l.heures, l.tauxHoraire, l.minimum])).toEqual([
      ['2025-12', 154, 4.35, 669.9], ['2026-01', 147, 4.5, 661.5], ['2026-02', 140, 4.5, 630],
    ]);
    expect(r.minimumTotal).toBe(1961.4);
  });

  it("n'exige rien sous le seuil", () => {
    const r = calculerStage({ debut: '2026-06-01', fin: '2026-07-10' });
    expect(r.heures).toBe(210);
    expect(r.gratificationDue).toBe(false);
    expect(r.minimumTotal).toBe(0);
    expect(r.alertes).toEqual([]);
  });

  it("le minimum ne dépend pas de l'âge", () => {
    const adulte = calculerStage({ debut: '2026-01-05', fin: '2026-03-27', dateNaissance: '2000-01-01' });
    const mineur = calculerStage({ debut: '2026-01-05', fin: '2026-03-27', dateNaissance: '2009-01-01' });
    expect(mineur.minimumTotal).toBe(adulte.minimumTotal);
  });
});

describe('alertes', () => {
  it('signale une gratification manquante au-delà du seuil', () => {
    expect(codes(calculerStage({ debut: '2026-01-05', fin: '2026-03-27' }))).toContain('gratification_manquante');
  });

  it('signale une gratification inférieure au minimum', () => {
    const r = calculerStage({ debut: '2026-01-05', fin: '2026-03-27', gratificationMensuelle: 400 });
    expect(codes(r)).toContain('gratification_insuffisante');
    expect(codes(r)).not.toContain('gratification_manquante');
  });

  it('accepte une gratification égale au minimum mensuel', () => {
    const r = calculerStage({ debut: '2026-01-05', fin: '2026-03-27', gratificationMensuelle: 682.5 });
    expect(r.prevuTotal).toBe(1890);
    expect(r.alertes).toEqual([]);
  });

  it('signale une durée supérieure à 6 mois de présence', () => {
    expect(codes(calculerStage({ debut: '2026-01-05', fin: '2026-07-31', gratificationMensuelle: 800 }))).toContain('duree_max');
  });

  it('signale un mineur, puis des horaires trop longs pour lui', () => {
    const base = { debut: '2026-01-05', fin: '2026-03-27', dateNaissance: '2008-06-01', gratificationMensuelle: 800 };
    expect(codes(calculerStage(base))).toEqual(['mineur']);
    expect(codes(calculerStage({ ...base, heuresParSemaine: 39 }))).toEqual(['mineur', 'mineur_horaires']);
  });

  it('signale un stagiaire de moins de 16 ans comme une erreur', () => {
    const r = calculerStage({ debut: '2026-01-05', fin: '2026-02-06', dateNaissance: '2011-01-01' });
    expect(r.ageAuDebut).toBe(15);
    expect(r.alertes).toEqual([{ code: 'moins_16_ans', niveau: 'erreur' }]);
  });

  it("prévient quand le plafond de l'année est estimé", () => {
    const r = calculerStage({ debut: '2028-01-03', fin: '2028-03-31', gratificationMensuelle: 700 });
    expect(r.gratificationDue).toBe(true);
    expect(codes(r)).toContain('plafond_estime');
  });
});

describe('statut du stage', () => {
  it('se déduit des dates', () => {
    expect(statutStage('2026-03-01', '2026-05-31', '2026-02-01')).toBe('prevu');
    expect(statutStage('2026-03-01', '2026-05-31', '2026-03-01')).toBe('en_cours');
    expect(statutStage('2026-03-01', '2026-05-31', '2026-05-31')).toBe('en_cours');
    expect(statutStage('2026-03-01', '2026-05-31', '2026-06-01')).toBe('termine');
  });

  it('un stage interrompu le reste', () => {
    expect(statutStage('2026-03-01', '2026-05-31', '2026-04-01', true)).toBe('interrompu');
  });

  it('compte les jours avant la fin', () => {
    expect(joursAvantFin('2026-05-31', '2026-05-01')).toBe(30);
    expect(joursAvantFin('2026-05-31', '2026-06-02')).toBe(-2);
  });
});
