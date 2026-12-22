import { describe, expect, it } from 'vitest';
import {
  MOTIF_MIN, aIrregulariteActive, irregularitesActives, leverIrregularite, leveesDuRao, motifValide, retirerSignalementAuto, signaler,
  synchroniser, type OffreRegulable,
} from '../actRegularite';

const offre = (extra: Partial<OffreRegulable> = {}): OffreRegulable => ({ conforme: true, ...extra });
const LEVEE = { motif: 'Titulaire confirmé par courrier du maître d\'ouvrage', par: 'Khaldoun S.', le: '2026-12-16T09:30:00.000Z' };

describe('signaler', () => {
  it('rend l\'offre non conforme avec le motif, en gardant l\'état d\'avant', () => {
    const o = signaler(offre(), { code: 'non_titulaire', motif: 'Non titulaire du lot 5', source: 'auto' });
    expect(o.conforme).toBe(false);
    expect(o.motif_nc).toBe('Non titulaire du lot 5');
    expect(o.avant_irregularite).toEqual({ conforme: true, motif_nc: undefined });
    expect(aIrregulariteActive(o, 'non_titulaire')).toBe(true);
  });
  it('cumule les motifs de plusieurs signalements', () => {
    let o = signaler(offre(), { code: 'non_titulaire', motif: 'A', source: 'auto' });
    o = signaler(o, { code: 'tardive', motif: 'B', source: 'auto' });
    expect(o.motif_nc).toBe('A ; B');
    expect(irregularitesActives(o)).toHaveLength(2);
  });
  it('met à jour le motif d\'un signalement actif sans le dupliquer', () => {
    let o = signaler(offre(), { code: 'tardive', motif: 'ancien', source: 'auto' });
    o = signaler(o, { code: 'tardive', motif: 'nouveau', source: 'auto' });
    expect(o.irregularites).toHaveLength(1);
    expect(o.motif_nc).toBe('nouveau');
  });
});

describe('retirerSignalementAuto', () => {
  it('rétablit la conformité d\'origine quand la cause a disparu', () => {
    const o = retirerSignalementAuto(signaler(offre(), { code: 'hors_secteur', motif: 'M', source: 'auto' }), 'hors_secteur');
    expect(o.conforme).toBe(true);
    expect(o.avant_irregularite).toBeUndefined();
    expect(o.irregularites).toEqual([]);
  });
  it('rétablit une non-conformité posée à la main avant le signalement', () => {
    const base = offre({ conforme: false, motif_nc: 'Kbis manquant' });
    const flagged = signaler(base, { code: 'tardive', motif: 'Tardive', source: 'auto' });
    expect(flagged.motif_nc).toBe('Tardive');
    const retire = retirerSignalementAuto(flagged, 'tardive');
    expect(retire.conforme).toBe(false);
    expect(retire.motif_nc).toBe('Kbis manquant');
  });
  it('ne retire jamais un signalement manuel ni un signalement levé', () => {
    const manuel = signaler(offre(), { code: 'autre', motif: 'Prix anormalement bas', source: 'manuel' });
    expect(retirerSignalementAuto(manuel, 'autre')).toBe(manuel);
    const leve = leverIrregularite(signaler(offre(), { code: 'non_titulaire', motif: 'M', source: 'auto' }), 'non_titulaire', LEVEE);
    expect(retirerSignalementAuto(leve, 'non_titulaire')).toBe(leve);
  });
});

describe('leverIrregularite', () => {
  const flagged = () => signaler(offre(), { code: 'non_titulaire', motif: 'Non titulaire du lot 5', source: 'auto' });

  it('exige un motif écrit d\'au moins ' + MOTIF_MIN + ' caractères', () => {
    expect(() => leverIrregularite(flagged(), 'non_titulaire', { ...LEVEE, motif: '' })).toThrow(/motif écrit/);
    expect(() => leverIrregularite(flagged(), 'non_titulaire', { ...LEVEE, motif: '   ok   ' })).toThrow(/motif écrit/);
    expect(motifValide('x'.repeat(MOTIF_MIN))).toBe(true);
    expect(motifValide(undefined)).toBe(false);
  });
  it('exige un auteur et une date', () => {
    expect(() => leverIrregularite(flagged(), 'non_titulaire', { ...LEVEE, par: ' ' })).toThrow(/auteur/);
    expect(() => leverIrregularite(flagged(), 'non_titulaire', { ...LEVEE, le: '' })).toThrow(/auteur/);
  });
  it('lève le signalement, rétablit la conformité et garde la trace de la levée', () => {
    const o = leverIrregularite(flagged(), 'non_titulaire', LEVEE);
    expect(o.conforme).toBe(true);
    expect(o.irregularites?.[0].levee).toEqual(LEVEE);
    expect(irregularitesActives(o)).toHaveLength(0);
    expect(leveesDuRao([{ ...o, lot_id: 'l5', entreprise_id: 'e1' }])).toEqual([
      { lot_id: 'l5', entreprise_id: 'e1', code: 'non_titulaire', signalement: 'Non titulaire du lot 5', levee: LEVEE },
    ]);
  });
  it('reste non conforme tant qu\'un autre signalement est actif', () => {
    let o = signaler(flagged(), { code: 'tardive', motif: 'Tardive', source: 'auto' });
    o = leverIrregularite(o, 'non_titulaire', LEVEE);
    expect(o.conforme).toBe(false);
    expect(o.motif_nc).toBe('Tardive');
  });
  it('refuse de lever un signalement absent ou déjà levé', () => {
    expect(() => leverIrregularite(offre(), 'tardive', LEVEE)).toThrow(/Aucun signalement actif/);
    const leve = leverIrregularite(flagged(), 'non_titulaire', LEVEE);
    expect(() => leverIrregularite(leve, 'non_titulaire', LEVEE)).toThrow(/Aucun signalement actif/);
  });
  it('un contrôle automatique rejoué ne repose pas un signalement levé', () => {
    const leve = leverIrregularite(flagged(), 'non_titulaire', LEVEE);
    const rejoue = signaler(leve, { code: 'non_titulaire', motif: 'Non titulaire du lot 5', source: 'auto' });
    expect(rejoue).toBe(leve);
    expect(rejoue.conforme).toBe(true);
  });
});

describe('synchroniser', () => {
  it('ne touche pas une offre sans signalement', () => {
    const o = offre({ conforme: false, motif_nc: 'Manuel' });
    expect(synchroniser(o)).toBe(o);
  });
});
