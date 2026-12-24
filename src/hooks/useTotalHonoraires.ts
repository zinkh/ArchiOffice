import { useEffect, useMemo, useRef } from 'react';
import { grossFee, roundFee, type FeeInputs, type FeeRounding } from '../lib/proposalFees';
import { lireDonnees } from '../lib/tranches';
import { ajusterBase, avecTotauxHonoraires, totalHonoraires, type DocHonoraires, type TotalHonoraires } from '../lib/totalHonoraires';

export interface HonorairesEdites extends DocHonoraires {
  construction_cost?: number | null;
  base_fee_percent?: number | null;
  complexity_rate?: number | null;
  mission_scope?: string | null;
  scope_share_pct?: number | null;
}
type Patch = { amount?: number; fee_gross?: number; fee_distribution?: string };

const ecart = (a: unknown, b: number): boolean => a === null || a === undefined || Math.abs(Number(a) - b) > 0.001;

/**
 * Tient à jour les honoraires d'un document en cours de saisie (proposition ou appel d'offres) :
 *  - les facteurs (travaux, %, complexité, périmètre) fixent la base ;
 *  - un changement de base redimensionne les missions de base, et elles seules ;
 *  - le total net HT suit la somme de toutes les missions.
 * À l'ouverture (nouvelle `cle`), des missions de base déjà chiffrées ne sont pas ramenées à la base :
 * leur écart peut être voulu.
 */
export function useTotalHonoraires(doc: HonorairesEdites, cle: string, onPatch: (patch: Patch) => void): TotalHonoraires {
  const {
    amount, fee_gross, fee_distribution, fee_rounding, discount_mode, discount_value, vat_rate, decimal_precision,
    construction_cost, base_fee_percent, complexity_rate, mission_scope, scope_share_pct,
  } = doc;
  const total = useMemo(
    () => totalHonoraires({ amount, fee_gross, fee_distribution, fee_rounding, discount_mode, discount_value, vat_rate }),
    [amount, fee_gross, fee_distribution, fee_rounding, discount_mode, discount_value, vat_rate],
  );
  const theorique = grossFee({
    constructionCost: construction_cost, baseFeePercent: base_fee_percent, complexityRate: complexity_rate,
    scope: mission_scope as FeeInputs['scope'], scopeSharePct: scope_share_pct,
  });
  const calculee = theorique === null ? null : roundFee(theorique, fee_rounding as FeeRounding | null);

  const vu = useRef<{ cle: string; calculee: number | null; base: number; precision: unknown } | null>(null);
  useEffect(() => {
    const avant = vu.current?.cle === cle ? vu.current : null;
    const normalise = avecTotauxHonoraires(doc);
    const saisie = Number(normalise.fee_gross) || 0;
    const base = calculee !== null && avant?.calculee !== calculee ? calculee : saisie;
    vu.current = { cle, calculee, base, precision: decimal_precision };

    const donnees = lireDonnees(normalise.fee_distribution);
    const sansMontant = totalHonoraires(normalise).base === 0;
    const redimensionner = avant ? avant.base !== base || avant.precision !== decimal_precision : ecart(saisie, base) || sansMontant;
    const repartition = donnees && redimensionner
      ? JSON.stringify({ ...donnees, missions: ajusterBase(donnees.missions, base, decimal_precision) })
      : normalise.fee_distribution;
    const net = totalHonoraires({ ...normalise, fee_gross: base, fee_distribution: repartition }).netHT;

    const patch: Patch = {
      ...(ecart(fee_gross, base) ? { fee_gross: base } : {}),
      ...(ecart(amount, net) ? { amount: net } : {}),
      ...(repartition && repartition !== fee_distribution ? { fee_distribution: repartition } : {}),
    };
    if (Object.keys(patch).length > 0) onPatch(patch);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cle, calculee, amount, fee_gross, fee_distribution, fee_rounding, discount_mode, discount_value, decimal_precision]);

  return total;
}
