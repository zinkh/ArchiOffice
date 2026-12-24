import { useTranslation } from 'react-i18next';
import { formatCurrency } from '../../lib/utils';
import { scopeShare } from '../../lib/proposalFees';
import type { TotalHonoraires } from '../../lib/totalHonoraires';

interface DetailHonorairesProps {
  total: TotalHonoraires;
  scope?: string | null;
  sharePct?: number | null;
}

/** Du montant des missions au net HT : base au pourcentage, forfaits, remise, arrondi. */
export function DetailHonoraires({ total, scope, sharePct }: DetailHonorairesProps) {
  const { t } = useTranslation();
  if (total.brut <= 0) return null;
  const pct = scopeShare(scope === 'pc' ? 'pc' : 'complete', sharePct);
  const lignes: Array<[string, string]> = [
    ...(scope === 'pc' ? [[t('proposals_fee_full_mission'), formatCurrency(total.base / (pct / 100))] as [string, string]] : []),
    [scope === 'pc' ? t('proposals_fee_scope_applied', { pct }) : t('proposals_fee_base'), formatCurrency(total.base)],
    ...(total.forfaits !== 0 ? [
      [t('proposals_fee_fixed'), formatCurrency(total.forfaits)],
      [t('proposals_fee_before_discount'), formatCurrency(total.brut)],
    ] as Array<[string, string]> : []),
    ...(total.remise > 0 ? [[t('proposals_fee_discount'), `- ${formatCurrency(total.remise)}`] as [string, string]] : []),
    ...(total.arrondi !== 0 ? [[t('proposals_fee_rounding'), formatCurrency(total.arrondi)] as [string, string]] : []),
  ];
  return (
    <dl className="text-xs text-[var(--tblr-text)] grid grid-cols-[1fr_auto] gap-x-6 gap-y-1 max-w-xl" aria-label={t('proposals_fee_detail')}>
      <dt className="font-bold uppercase tracking-wider text-[var(--tblr-muted)] col-span-2">{t('proposals_fee_detail')}</dt>
      {lignes.map(([libelle, montant]) => (
        <div key={libelle} className="contents"><dt>{libelle}</dt><dd className="text-right tabular-nums">{montant}</dd></div>
      ))}
      <dt className="font-bold">{t('proposals_fee_net_ht')}</dt><dd className="text-right font-bold tabular-nums">{formatCurrency(total.netHT)}</dd>
    </dl>
  );
}
