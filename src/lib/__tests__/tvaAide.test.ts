// Les infobulles de la TVA construisent leurs clés : une clé absente s'afficherait telle quelle.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import fr from '../../locales/fr';
import en from '../../locales/en';
import { deductionProposee } from '../tvaMensuelle';

const source = readFileSync(new URL('../../components/tva/TvaAide.tsx', import.meta.url), 'utf8');
const sujets = [...source.split('PARAGRAPHES: Record')[1].split('};')[0].matchAll(/(\w+): (\d)/g)].map(m => [m[1], Number(m[2])] as const);
const parts = [...source.split('const PARTS = [')[1].split(']')[0].matchAll(/'(\w+)'/g)].map(m => m[1]);

describe('Infobulles de la TVA', () => {
  it.each([['fr', fr], ['en', en]])('ont tous leurs textes (%s)', (_langue, textes) => {
    expect(sujets.length).toBe(12);
    const cles = [...sujets.flatMap(([s, n]) => ['titre', ...Array.from({ length: n }, (_, i) => String(i + 1))].map(x => `${s}_${x}`)), ...parts.flatMap(p => [`part_${p}`, `part_${p}_taux`]), 'comptable'];
    expect(cles.filter(c => !(textes as Record<string, string>)[`tva_aide_${c}`])).toEqual([]);
  });

  it('annoncent la même part que celle proposée à la saisie', () => {
    const attendu = { hotel: 'Hôtel', transport: 'Train', voiture: 'Location de voiture', carburant: 'Carburant', utilitaire: 'Carburant utilitaire', repas: 'Restaurant', peage: 'Péage' };
    for (const [part, categorie] of Object.entries(attendu)) {
      expect((fr as Record<string, string>)[`tva_aide_part_${part}_taux`]).toBe(`${deductionProposee(categorie)}\u00a0%`);
    }
  });
});
