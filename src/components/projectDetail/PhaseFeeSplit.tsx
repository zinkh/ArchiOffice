import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { formatPourcentage, repartirParPhase, type PhaseHonoraires } from '../../lib/repartitionPhases';
import { formatCurrency } from '../../lib/utils';

/** Répartition proposée tant qu'aucun contrat n'est rattaché à l'affaire. */
const DEFAULT_PHASES: PhaseHonoraires[] = [
  { id: 'esquisse', name: 'ESQ', pct: 10 }, { id: 'aps', name: 'APS', pct: 12 },
  { id: 'apd', name: 'APD', pct: 14 }, { id: 'pro', name: 'PRO', pct: 18 },
  { id: 'act', name: 'ACT', pct: 7 }, { id: 'visa', name: 'VISA', pct: 7 },
  { id: 'det', name: 'DET', pct: 25 }, { id: 'aor', name: 'AOR', pct: 7 },
];

/** Part et montant HT de chaque phase, d'après les missions du contrat. */
export default function PhaseFeeSplit({ honoraires, missions }: {
  honoraires: number;
  missions?: Array<PhaseHonoraires & { incluse?: boolean }> | null;
}) {
  const { t } = useTranslation();
  const repartition = useMemo(
    () => repartirParPhase(honoraires, missions?.filter(m => m.incluse) ?? DEFAULT_PHASES),
    [honoraires, missions],
  );
  if (honoraires <= 0 || repartition.phases.length === 0) return null;

  return (
    <div className="pt-2 border-t border-[var(--tblr-border)]">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 mb-3">
        <p className="text-[0.6875rem] font-bold uppercase tracking-wider text-[var(--tblr-muted)]">{t('projectdetail_fees_split_title')}</p>
        <p className={`text-xs font-semibold tabular-nums ${repartition.complete ? 'text-[var(--tblr-muted)]' : 'text-amber-700 dark:text-amber-400'}`}>
          {t('projectdetail_fees_split_total', { pct: formatPourcentage(repartition.totalPct), amount: formatCurrency(repartition.totalMontant) })}
        </p>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-8 gap-2">
        {repartition.phases.map(phase => (
          <div key={phase.id} className="min-w-0 flex flex-col justify-between text-center p-3 rounded-lg bg-[var(--tblr-surface-2)] border border-[var(--tblr-border)]">
            <p className="text-[0.6875rem] font-bold uppercase break-words text-[var(--tblr-muted)]">{phase.name}</p>
            <div className="mt-1 tabular-nums whitespace-nowrap">
              <p className="text-sm font-bold text-[var(--tblr-text)]">{formatPourcentage(phase.pct)}</p>
              <p className="text-xs text-[var(--tblr-muted)] mt-0.5">{formatCurrency(phase.montant)}</p>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
