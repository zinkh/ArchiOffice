import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { formatPourcentage, repartirParPhase, type PhaseHonoraires } from '../../lib/repartitionPhases';
import { facturationParPhase, type NoteFacturable } from '../../lib/facturationPhases';
import type { FactureLue } from '../../lib/previsionnelMissions';
import { formatCurrency } from '../../lib/utils';

/** Répartition proposée tant qu'aucun contrat n'est rattaché à l'affaire. */
const DEFAULT_PHASES: PhaseHonoraires[] = [
  { id: 'esquisse', name: 'ESQ', pct: 10 }, { id: 'aps', name: 'APS', pct: 12 },
  { id: 'apd', name: 'APD', pct: 14 }, { id: 'pro', name: 'PRO', pct: 18 },
  { id: 'act', name: 'ACT', pct: 7 }, { id: 'visa', name: 'VISA', pct: 7 },
  { id: 'det', name: 'DET', pct: 25 }, { id: 'aor', name: 'AOR', pct: 7 },
];

/** Part, montant HT, facturé et reste à facturer de chaque phase, d'après les missions du contrat. */
export default function PhaseFeeSplit({ honoraires, missions, factures, notes }: {
  honoraires: number;
  missions?: Array<PhaseHonoraires & { incluse?: boolean }> | null;
  factures: FactureLue[];
  /** `null` tant que les notes ne sont pas lues : le facturé n'est alors pas affiché. */
  notes: NoteFacturable[] | null;
}) {
  const { t } = useTranslation();
  const repartition = useMemo(
    () => repartirParPhase(honoraires, missions?.filter(m => m.incluse) ?? DEFAULT_PHASES),
    [honoraires, missions],
  );
  const suivi = useMemo(
    () => (notes ? facturationParPhase(repartition.phases, factures, notes) : null),
    [repartition, factures, notes],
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
      <div className="grid grid-cols-[repeat(auto-fill,minmax(9.25rem,1fr))] gap-2">
        {repartition.phases.map(phase => {
          const avancement = suivi?.parPhase[phase.id];
          return (
            <div key={phase.id} className="min-w-0 flex flex-col justify-between gap-1 px-2.5 py-2 rounded-lg bg-[var(--tblr-surface-2)] border border-[var(--tblr-border)]">
              <p className="text-[0.6875rem] leading-tight font-bold uppercase break-words text-[var(--tblr-muted)]">{phase.name}</p>
              <dl className="grid grid-cols-[auto_1fr] gap-x-1.5 text-[0.6875rem] leading-snug tabular-nums whitespace-nowrap text-[var(--tblr-muted)]">
                <dt className="text-xs font-bold text-[var(--tblr-text)]">{formatPourcentage(phase.pct)}</dt>
                <dd className="text-right text-xs">{formatCurrency(phase.montant)}</dd>
                {avancement && (
                  <>
                    <dt>{t('projectdetail_fees_split_billed')}</dt>
                    <dd className="text-right">{formatCurrency(avancement.facture)}</dd>
                    <dt>{t('projectdetail_fees_split_left')}</dt>
                    <dd className={`text-right font-semibold ${avancement.reste < 0 ? 'text-red-600' : 'text-[var(--tblr-text)]'}`}>{formatCurrency(avancement.reste)}</dd>
                  </>
                )}
              </dl>
            </div>
          );
        })}
      </div>
      {suivi && (
        <p className="mt-3 text-xs text-[var(--tblr-muted)] tabular-nums">
          {[
            t('projectdetail_fees_split_progress', { billed: formatCurrency(suivi.facture), left: formatCurrency(suivi.reste) }),
            suivi.enPreparation > 0 && t('projectdetail_fees_split_pending', { amount: formatCurrency(suivi.enPreparation) }),
            suivi.sansPhase !== 0 && t('projectdetail_fees_split_unassigned', { amount: formatCurrency(suivi.sansPhase) }),
          ].filter(Boolean).join(' ')}
        </p>
      )}
    </div>
  );
}
