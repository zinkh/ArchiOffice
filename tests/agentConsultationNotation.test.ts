import { describe, expect, it } from 'vitest';
import { noterOffres } from '../packages/archioffice-agents/src/server/consultationNotation';
import { classerOffres } from '../src/lib/actNotation';

// La copie du paquet agents doit donner les mêmes notes et rangs que le calcul de l'écran.
describe('notation des offres : copie du paquet agents', () => {
  const criteres = [
    { id: 'prix', nom: 'Prix', poids: 60 }, { id: 'tech', nom: 'Technique', poids: 20 }, { id: 'meth', nom: 'Méthodologie', poids: 20, points_max: 5 },
  ];
  const offres = [
    { montant_base: 1000, conforme: true, note_technique: 80, notes_criteres: { meth: 4 } },
    { montant_base: 900, conforme: true, note_technique: 60, notes_criteres: { meth: 5 } },
    { montant_base: 800, conforme: false },
    { montant_base: 700, conforme: true, partielle: true },
    { montant_base: 1000, conforme: true, note_technique: 80, notes_criteres: { meth: 4 } },
  ];

  it('donne les mêmes totaux et rangs que src/lib/actNotation', () => {
    const copie = noterOffres(offres, criteres);
    const ecran = classerOffres(offres, criteres);
    offres.forEach((o, i) => {
      const l = ecran.find(x => x.offre === o)!;
      expect(copie[i].total).toBe(l.total);
      expect(copie[i].rang).toBe(l.rang);
      expect(copie[i].prix).toBe(l.notePrix);
    });
  });

  it('applique la grille par défaut sans critères (prix 60, technique 40)', () => {
    const [a, b] = noterOffres([{ montant_base: 100, conforme: true, note_technique: 50 }, { montant_base: 200, conforme: true, note_technique: 100 }], []);
    expect(a.total).toBe(80);
    expect(b.total).toBe(70);
    expect(a.rang).toBe(1);
  });
});
