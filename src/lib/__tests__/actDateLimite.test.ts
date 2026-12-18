import { describe, expect, it } from 'vitest';
import {
  controlerOffre, controlerPiece, decider, instantLimite, instantParis, pieceBloquee, decisionsTardivesDuRao, type PieceOffre,
} from '../actDateLimite';

// Limite d'hiver : jeudi 10 décembre 2026 à 12 h, heure de Paris (UTC+1) = 11 h UTC.
const HIVER = { date: '2026-12-10', heure: '12:00' };
const piece = (extra: Partial<PieceOffre> = {}): PieceOffre => ({ id: 'p1', type: 'dpgf', ...extra });
const DECISION = { decision: 'acceptee' as const, motif: 'Retard dû à une panne de la plateforme de dépôt', par: 'Khaldoun S.', le: '2026-12-16T09:30:00.000Z' };

describe('instants de Paris', () => {
  it('convertit l\'heure d\'hiver (UTC+1) et d\'été (UTC+2)', () => {
    expect(instantParis('2026-12-10', '12:00')?.toISOString()).toBe('2026-12-10T11:00:00.000Z');
    expect(instantParis('2026-07-10', '12:00')?.toISOString()).toBe('2026-07-10T10:00:00.000Z');
  });
  it('gère les nuits de changement d\'heure', () => {
    expect(instantParis('2026-03-28', '12:00')?.toISOString()).toBe('2026-03-28T11:00:00.000Z'); // veille : hiver
    expect(instantParis('2026-03-29', '03:00')?.toISOString()).toBe('2026-03-29T01:00:00.000Z'); // 3 h = été
    expect(instantParis('2026-03-30', '12:00')?.toISOString()).toBe('2026-03-30T10:00:00.000Z'); // lendemain : été
    expect(instantParis('2026-10-25', '12:00')?.toISOString()).toBe('2026-10-25T11:00:00.000Z'); // retour à l'hiver
  });
  it('refuse une date ou une heure impossible', () => {
    expect(instantParis('2026-02-31', '10:00')).toBeNull();
    expect(instantParis('2026-12-10', '25:00')).toBeNull();
    expect(instantParis('10/12/2026', '10:00')).toBeNull();
  });
  it('sans heure, la limite est la fin de journée de Paris', () => {
    const l = instantLimite('2026-12-10', '');
    expect(l?.heureConnue).toBe(false);
    expect(l?.instant.toISOString()).toBe('2026-12-10T22:59:00.000Z');
    expect(instantLimite(undefined, '12:00')).toBeNull();
  });
});

describe('controlerPiece', () => {
  it('accepte un dépôt avant la limite et pile à la limite', () => {
    expect(controlerPiece({ depose_le: '2026-12-10T10:59:00.000Z' }, HIVER).etat).toBe('dans_les_delais');
    expect(controlerPiece({ depose_le: '2026-12-10T11:00:00.000Z' }, HIVER).etat).toBe('dans_les_delais');
  });
  it('bloque un dépôt une minute après la limite, avec le retard', () => {
    const c = controlerPiece({ depose_le: '2026-12-10T11:01:00.000Z' }, HIVER);
    expect(c).toMatchObject({ etat: 'tardive', cause: 'depot', retardMinutes: 1 });
    expect(c.message).toMatch(/après la date limite/);
  });
  it('compare en heure de Paris : 12 h 30 de Paris le jour dit est tardif', () => {
    expect(controlerPiece({ depose_le: '2026-12-10T11:30:00.000Z' }, HIVER).etat).toBe('tardive');
  });
  it('une date seule : avant, après, ou le jour même (à vérifier)', () => {
    expect(controlerPiece({ depose_le: '2026-12-09' }, HIVER).etat).toBe('dans_les_delais');
    expect(controlerPiece({ depose_le: '2026-12-11' }, HIVER).etat).toBe('tardive');
    expect(controlerPiece({ depose_le: '2026-12-10' }, HIVER).etat).toBe('a_verifier');
  });
  it('bloque une signature postérieure à la limite', () => {
    const c = controlerPiece({ depose_le: '2026-12-09T09:00:00.000Z', signe_le: '2026-12-11' }, HIVER);
    expect(c).toMatchObject({ etat: 'tardive', cause: 'signature' });
  });
  it('signale l\'absence de date de dépôt et l\'absence de limite sans bloquer', () => {
    expect(controlerPiece({}, HIVER).etat).toBe('sans_date');
    expect(controlerPiece({ depose_le: '2026-12-20T09:00:00.000Z' }, {}).etat).toBe('sans_limite');
  });
  it('sans heure de limite, un dépôt le jour dit à 20 h reste dans les délais (fin de journée)', () => {
    expect(controlerPiece({ depose_le: '2026-12-10T19:00:00.000Z' }, { date: '2026-12-10' }).etat).toBe('dans_les_delais');
    expect(controlerPiece({ depose_le: '2026-12-10T23:30:00.000Z' }, { date: '2026-12-10' }).etat).toBe('tardive');
  });
  it('en été, 12 h 30 de Paris (10 h 30 UTC) est tardif pour une limite de 12 h', () => {
    const ete = { date: '2026-07-10', heure: '12:00' };
    expect(controlerPiece({ depose_le: '2026-07-10T10:30:00.000Z' }, ete).etat).toBe('tardive');
    expect(controlerPiece({ depose_le: '2026-07-10T09:59:00.000Z' }, ete).etat).toBe('dans_les_delais');
  });
});

describe('blocage et décision motivée', () => {
  const tardive = piece({ depose_le: '2026-12-10T13:00:00.000Z' });

  it('une pièce tardive est bloquée et signale l\'offre', () => {
    expect(pieceBloquee(tardive, HIVER)).toBe(true);
    const r = controlerOffre([piece({ id: 'ok', depose_le: '2026-12-09T09:00:00.000Z' }), tardive], HIVER);
    expect(r.bloquees).toHaveLength(1);
    expect(r.signalement).toMatchObject({ code: 'tardive', source: 'auto' });
    expect(r.signalement?.motif).toMatch(/DPGF/);
  });
  it('une décision d\'acceptation motivée débloque la pièce et lève le signalement', () => {
    const decidee = decider(tardive, DECISION);
    expect(decidee.decision_tardive?.motif).toBe(DECISION.motif);
    expect(pieceBloquee(decidee, HIVER)).toBe(false);
    expect(controlerOffre([decidee], HIVER).signalement).toBeNull();
  });
  it('un refus tracé laisse la pièce bloquée', () => {
    const refusee = decider(tardive, { ...DECISION, decision: 'refusee' });
    expect(pieceBloquee(refusee, HIVER)).toBe(true);
    expect(controlerOffre([refusee], HIVER).signalement).not.toBeNull();
  });
  it('refuse une décision sans motif suffisant, sans auteur ou sans date', () => {
    expect(() => decider(tardive, { ...DECISION, motif: 'ok' })).toThrow(/motif écrit/);
    expect(() => decider(tardive, { ...DECISION, par: '' })).toThrow(/auteur/);
    expect(() => decider(tardive, { ...DECISION, le: '' })).toThrow(/auteur/);
  });
  it('les pièces sans date ou à vérifier alertent sans bloquer', () => {
    const r = controlerOffre([piece(), piece({ id: 'p2', depose_le: '2026-12-10' })], HIVER);
    expect(r.bloquees).toHaveLength(0);
    expect(r.alertes).toHaveLength(2);
    expect(r.signalement).toBeNull();
  });
  it('reprend les décisions dans le RAO', () => {
    const decidee = decider(tardive, DECISION);
    const l = decisionsTardivesDuRao([{ lot_id: 'l5', entreprise_id: 'e1', pieces: [decidee, piece({ id: 'x' })] }]);
    expect(l).toHaveLength(1);
    expect(l[0]).toMatchObject({ lot_id: 'l5', entreprise_id: 'e1', decision: DECISION });
  });
});
