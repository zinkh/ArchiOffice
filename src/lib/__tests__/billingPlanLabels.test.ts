import { describe, it, expect } from 'vitest';
import { PLANS, PLAN_ORDER } from '../billing';
import fr from '../../locales/fr';
import en from '../../locales/en';

const frDict = fr as Record<string, string>;
const enDict = en as Record<string, string>;

describe('libellés des formules : billing.ts et traductions', () => {
  it('chaque formule a un nom dans les deux langues, identique à billing.ts en français', () => {
    for (const id of PLAN_ORDER) {
      expect(frDict[`billing_plan_name_${id}`]).toBe(PLANS[id].name);
      expect(enDict[`billing_plan_name_${id}`]).toBeTruthy();
    }
  });

  it('chaque ligne de fonctionnalité a sa clé fr (texte identique à billing.ts) et sa clé en', () => {
    for (const id of PLAN_ORDER) {
      PLANS[id].features.forEach((feature, i) => {
        const key = `billing_plan_${id}_f${i + 1}`;
        expect(frDict[key], key).toBe(feature);
        expect(enDict[key], key).toBeTruthy();
      });
    }
  });

  it('aucune clé de fonctionnalité orpheline : pas de ligne traduite au-delà de la liste', () => {
    for (const id of PLAN_ORDER) {
      const next = `billing_plan_${id}_f${PLANS[id].features.length + 1}`;
      expect(frDict[next], next).toBeUndefined();
      expect(enDict[next], next).toBeUndefined();
    }
  });
});
