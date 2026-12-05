import { describe, it, expect } from 'vitest';
import { PLANS, PLAN_ORDER, formatPrice } from '../billing';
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

  it('la section tarifs de la landing suit les prix de billing.ts', () => {
    expect(frDict.landing3_pricing_tier1_price).toBe(formatPrice(PLANS.starter.price_monthly));
    expect(frDict.landing3_pricing_tier2_price).toBe(formatPrice(PLANS.pro.price_monthly));
    // En anglais le symbole précède le montant : on compare les chiffres.
    expect(enDict.landing3_pricing_tier1_price).toContain(String(PLANS.starter.price_monthly / 100));
    expect(enDict.landing3_pricing_tier2_price).toContain(String(PLANS.pro.price_monthly / 100));
  });

  it('la landing a les lignes que Landing.tsx affiche (5, 6 et 6) dans les deux langues', () => {
    const counts: Record<string, number> = { tier1: 5, tier2: 6, tier3: 6 };
    for (const [tier, n] of Object.entries(counts)) {
      for (let i = 1; i <= n; i++) {
        expect(frDict[`landing3_pricing_${tier}_feat${i}`], `fr ${tier} ${i}`).toBeTruthy();
        expect(enDict[`landing3_pricing_${tier}_feat${i}`], `en ${tier} ${i}`).toBeTruthy();
      }
      expect(frDict[`landing3_pricing_${tier}_feat${n + 1}`]).toBeUndefined();
      expect(enDict[`landing3_pricing_${tier}_feat${n + 1}`]).toBeUndefined();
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
