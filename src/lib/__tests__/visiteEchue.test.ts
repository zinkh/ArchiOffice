import { describe, expect, it } from 'vitest';
import { creneauCommence, visiteEchue } from '../actVisites';

describe('visite échue (heure de Paris)', () => {
  const visite = '2026-12-21T09:00'; // 08:00 UTC

  it('commence à l\'heure du chantier, pas à celle du serveur', () => {
    expect(creneauCommence(visite, new Date('2026-12-21T07:59:00Z'))).toBe(false);
    expect(creneauCommence(visite, new Date('2026-12-21T08:00:00Z'))).toBe(true);
  });

  it('reste montrée jusqu\'à la fin du jour, puis disparaît', () => {
    expect(visiteEchue(visite, new Date('2026-12-21T22:59:00Z'))).toBe(false);
    expect(visiteEchue(visite, new Date('2026-12-21T23:00:00Z'))).toBe(true);
  });

  it('ne déclare rien d\'échu sur une date illisible', () => {
    expect(visiteEchue('bientôt')).toBe(false);
    expect(creneauCommence('bientôt')).toBe(false);
  });
});
