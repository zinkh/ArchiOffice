// Explications du calcul de la TVA, en infobulles sur l'écran et dans la saisie d'un achat.
import { useTranslation } from 'react-i18next';
import { InfoBulle } from '../ui/InfoBulle';

export type SujetTva = 'a_verser' | 'collectee_encaissements' | 'collectee_debits' | 'deductible' | 'credit' | 'declaration' | 'encaissements' | 'factures' | 'achats' | 'part' | 'regime' | 'immobilisation';

const PARAGRAPHES: Record<SujetTva, number> = {
  a_verser: 3, collectee_encaissements: 2, collectee_debits: 2, deductible: 2, credit: 2, declaration: 2,
  encaissements: 2, factures: 1, achats: 3, part: 1, regime: 2, immobilisation: 1,
};
/** Parts récupérables : BOFiP, BOI-TVA-DED-30-30 et suivants. À tenir en accord avec `deductionProposee`. */
const PARTS = ['courant', 'repas', 'peage', 'hotel', 'hotel_tiers', 'transport', 'voiture', 'carburant', 'utilitaire', 'cadeau'] as const;

export function TvaAide({ sujet, className }: { sujet: SujetTva; className?: string }) {
  const { t } = useTranslation();
  return (
    <InfoBulle label={t(`tva_aide_${sujet}_titre`)} className={className}>
      <p className="font-semibold">{t(`tva_aide_${sujet}_titre`)}</p>
      {Array.from({ length: PARAGRAPHES[sujet] }, (_, i) => <p key={i}>{t(`tva_aide_${sujet}_${i + 1}`)}</p>)}
      {(sujet === 'achats' || sujet === 'part') && (
        <dl>{PARTS.map(p => (
          <div key={p} className="flex items-baseline justify-between gap-3 py-1" style={{ borderTop: '1px solid var(--tblr-border)' }}>
            <dt>{t(`tva_aide_part_${p}`)}</dt><dd className="shrink-0 font-semibold tabular-nums">{t(`tva_aide_part_${p}_taux`)}</dd>
          </div>
        ))}</dl>
      )}
      {(sujet === 'achats' || sujet === 'part') && <p className="text-xs" style={{ color: 'var(--tblr-muted)' }}>{t('tva_aide_comptable')}</p>}
    </InfoBulle>
  );
}
