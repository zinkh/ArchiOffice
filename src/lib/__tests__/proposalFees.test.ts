import { describe, it, expect } from 'vitest';
import { roundFee, grossFee, applyDiscount, scopeShare, PC_SCOPE_DEFAULT_SHARE_PCT } from '../proposalFees';

describe('roundFee', () => {
  it('arrondit à l’euro, à la dizaine et à la centaine', () => {
    expect(roundFee(8000.05, 'euro')).toBe(8000);
    expect(roundFee(8004.5, 'ten')).toBe(8000);
    expect(roundFee(8050, 'hundred')).toBe(8100);
  });
  it('ne fait que ramener au centime sans arrondi', () => {
    expect(roundFee(8000.0549, 'none')).toBe(8000.05);
    expect(roundFee(NaN, 'euro')).toBe(0);
  });
});

describe('grossFee', () => {
  const base = { constructionCost: 277500, baseFeePercent: 2.8829001, complexityRate: 1 };
  it('un PC seul ne facture que la part de la mission complète', () => {
    expect(roundFee(grossFee(base)!, 'euro')).toBe(8000);
    expect(roundFee(grossFee({ ...base, scope: 'pc', scopeSharePct: 40 })!, 'euro')).toBe(3200);
  });
  it('utilise la part par défaut quand elle est absente', () => {
    expect(scopeShare('pc', 0)).toBe(PC_SCOPE_DEFAULT_SHARE_PCT);
    expect(scopeShare('complete', 12)).toBe(100);
  });
  it('rend null sans coût des travaux ou sans taux', () => {
    expect(grossFee({ constructionCost: 0, baseFeePercent: 3 })).toBeNull();
  });
});

describe('applyDiscount', () => {
  it('applique une remise en pourcentage, les lignes s’additionnent', () => {
    expect(applyDiscount(8000, { rounding: 'euro', discountMode: 'percent', discountValue: 10 }))
      .toEqual({ remise: 800, arrondi: 0, netHT: 7200 });
  });
  it('plafonne une remise en montant au brut', () => {
    expect(applyDiscount(8000, { discountMode: 'amount', discountValue: 99999 }).netHT).toBe(0);
  });
  it('rend l’arrondi à part quand il n’y a pas de remise', () => {
    expect(applyDiscount(8000.4, { rounding: 'euro' })).toEqual({ remise: 0, arrondi: -0.4, netHT: 8000 });
  });
});
