import { useTranslation } from 'react-i18next';
import { FORMES_GROUPEMENT, formeDuGroupement } from '../../lib/conventionsMoe';
import type { ContratConventions, ContratMOE, FormeGroupement } from '../../types';

/** Conventions annexées au PDF du contrat : cases à cocher et forme du groupement. */
export function ConventionsContrat({ contrat, onChange }: {
  contrat: Partial<ContratMOE>;
  onChange: (conventions: ContratConventions) => void;
}) {
  const { t } = useTranslation();
  const conventions = contrat.conventions ?? {};
  const nbCotraitants = contrat.cotraitants?.length ?? 0;
  const nbSousTraitants = contrat.sous_traitants?.length ?? 0;
  if (nbCotraitants + nbSousTraitants === 0) return null;

  return (
    <fieldset className="mt-6 p-4 rounded-lg space-y-3" style={{ background: 'var(--tblr-surface-2)', border: '1px solid var(--tblr-border)' }}>
      <legend className="sr-only">{t('contrat_conv_title')}</legend>
      <div>
        <p className="text-sm font-semibold" style={{ color: 'var(--tblr-text)' }}>{t('contrat_conv_title')}</p>
        <p className="text-xs mt-0.5" style={{ color: 'var(--tblr-muted)' }}>{t('contrat_conv_help')}</p>
      </div>
      {nbCotraitants > 0 && (
        <>
          <label className="flex items-center gap-2 text-sm" style={{ color: 'var(--tblr-text)' }}>
            <input type="checkbox" className="w-4 h-4" checked={conventions.cotraitance !== false}
              onChange={e => onChange({ ...conventions, cotraitance: e.target.checked })} />
            {t('contrat_conv_cotraitance')}
          </label>
          {conventions.cotraitance !== false && (
            <div className="pl-6">
              <label htmlFor="contrat-forme-groupement" className="block text-xs font-semibold mb-1" style={{ color: 'var(--tblr-muted)' }}>{t('contrat_conv_forme')}</label>
              <select id="contrat-forme-groupement" className="tblr-input w-full" value={formeDuGroupement({ conventions })}
                onChange={e => onChange({ ...conventions, forme: e.target.value as FormeGroupement })}>
                {Object.entries(FORMES_GROUPEMENT).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
              </select>
            </div>
          )}
        </>
      )}
      {nbSousTraitants > 0 && (
        <label className="flex items-center gap-2 text-sm" style={{ color: 'var(--tblr-text)' }}>
          <input type="checkbox" className="w-4 h-4" checked={conventions.sous_traitance !== false}
            onChange={e => onChange({ ...conventions, sous_traitance: e.target.checked })} />
          {t('contrat_conv_sous_traitance', { count: nbSousTraitants })}
        </label>
      )}
    </fieldset>
  );
}
