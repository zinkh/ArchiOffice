import { describe, expect, it } from 'vitest';
import { joursDePresence } from '../stagiairePresence';

describe('joursDePresence', () => {
  it('un jour par jour ouvré, sans week-end', () => {
    // Du lundi 2 au dimanche 8 mars 2026 : cinq jours ouvrés.
    const jours = joursDePresence([{ id: 'a', nom: 'Léa Martin', date_debut: '2026-03-02', date_fin: '2026-03-08' }]);
    expect(jours.map(j => j.date)).toEqual(['2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05', '2026-03-06']);
    expect(jours[0]).toMatchObject({ id: 's-a-2026-03-02', nom: 'Léa Martin', stagiaireId: 'a' });
  });

  it('écarte les jours fériés', () => {
    // 1er mai 2026 (vendredi) : férié.
    const jours = joursDePresence([{ id: 'b', nom: 'Paul Durand', date_debut: '2026-04-30', date_fin: '2026-05-04' }]);
    expect(jours.map(j => j.date)).toEqual(['2026-04-30', '2026-05-04']);
  });

  it('plusieurs stagiaires, période invalide ignorée', () => {
    const jours = joursDePresence([
      { id: 'a', nom: 'A', date_debut: '2026-03-02', date_fin: '2026-03-02' },
      { id: 'b', nom: 'B', date_debut: '2026-03-02', date_fin: '2026-03-02' },
      { id: 'c', nom: 'C', date_debut: '2026-03-10', date_fin: '2026-03-01' },
    ]);
    expect(jours.map(j => j.stagiaireId)).toEqual(['a', 'b']);
  });
});
