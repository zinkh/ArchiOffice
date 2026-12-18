// Barre d'outils de la répartition des honoraires, partagée par la fiche
// proposition (src/pages/Proposals.tsx) et l'onglet Honoraires d'un appel
// d'offres (src/components/HonorairesSection.tsx). Même grammaire que la barre
// du DPGF (src/components/pro/toolbar) : boutons secondaires de 32 px, un menu
// « Ajouter » pour les missions et les tranches, un menu « ⋯ » pour les outils
// moins fréquents (découpage en tranches, guide MOP), DESIGN.md.
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import {
  IconChevronDown, IconDots, IconFileSpreadsheet, IconListDetails, IconPlus,
} from '@tabler/icons-react';
import { ToolbarMenu } from './pro/toolbar/ToolbarMenu';
import { toolbarButtonClass } from './pro/toolbar/ProToolbar';
import type { ToolbarMenuEntry } from './pro/toolbar/toolbarState';
import { defaultFeeDistribution } from '../lib/feeDistribution';
import {
  ajouterTranche, activerTranches, desactiverTranches, lireDonnees, tranchesActives,
  type DonneesTranches,
} from '../lib/tranches';

export type FeeMissionCategory = 'Mission base' | 'Mission Exécution' | 'Missions complémentaires';

export interface FeeDistributionToolbarProps {
  /** JSON `fee_distribution` du document (proposition ou appel d'offres). */
  feeDistribution: string | undefined;
  onFeeDistributionChange: (feeDistribution: string) => void;
  decimals: number | undefined;
  onDecimalsChange: (decimals: number) => void;
  onAddMission: (category: FeeMissionCategory) => void;
  onExportXlsx: () => void;
  onLoadMop: () => void;
}

/** Entrées des menus, sorties du rendu pour être testées sans navigateur. */
export function feeToolbarEntries(opts: {
  t: (key: string) => string;
  donnees: DonneesTranches;
  apply: (fn: (d: DonneesTranches) => DonneesTranches) => void;
  onAddMission: (category: FeeMissionCategory) => void;
  onLoadMop: () => void;
}): { add: ToolbarMenuEntry[]; more: ToolbarMenuEntry[] } {
  const { t, donnees, apply, onAddMission, onLoadMop } = opts;
  const actif = tranchesActives(donnees);
  const aUneConditionnelle = (donnees.tranches ?? []).some(x => x.type === 'conditionnelle');
  const add: ToolbarMenuEntry[] = [
    { id: 'h-missions', heading: t('fee_toolbar_missions') },
    { id: 'add-base', label: t('fee_toolbar_add_base'), onClick: () => onAddMission('Mission base') },
    { id: 'add-exe', label: t('fee_toolbar_add_exe'), onClick: () => onAddMission('Mission Exécution') },
    { id: 'add-comp', label: t('fee_toolbar_add_comp'), onClick: () => onAddMission('Missions complémentaires') },
    { id: 'sep-tranches', separator: true },
    { id: 'h-tranches', heading: t('fee_toolbar_tranches') },
    {
      id: 'add-ferme', label: t('fee_tranches_add_firm'),
      // Ajouter une tranche découpe la répartition si ce n'était pas déjà fait.
      onClick: () => apply(d => ajouterTranche(tranchesActives(d) ? d : activerTranches(d), 'ferme')),
    },
    {
      id: 'add-cond', label: t('fee_tranches_add_cond'),
      onClick: () => apply(d => ajouterTranche(tranchesActives(d) ? d : activerTranches(d), 'conditionnelle')),
    },
  ];
  const more: ToolbarMenuEntry[] = [
    {
      id: 'toggle-tranches', label: t('fee_toolbar_split'), checked: actif,
      disabled: actif && aUneConditionnelle,
      hint: actif && aUneConditionnelle ? t('fee_tranches_cannot_disable') : t('fee_tranches_toggle'),
      onClick: () => apply(actif ? desactiverTranches : activerTranches),
    },
    { id: 'sep-mop', separator: true },
    { id: 'load-mop', label: t('fee_toolbar_load_mop'), hint: t('miqcp_wizard_load_phase_repartition_btn'), icon: <IconListDetails size={16} />, onClick: onLoadMop },
  ];
  return { add, more };
}

export function FeeDistributionToolbar({
  feeDistribution, onFeeDistributionChange, decimals, onDecimalsChange, onAddMission, onExportXlsx, onLoadMop,
}: FeeDistributionToolbarProps) {
  const { t } = useTranslation();
  const donnees = React.useMemo<DonneesTranches>(
    () => lireDonnees(feeDistribution) ?? (defaultFeeDistribution() as DonneesTranches),
    [feeDistribution],
  );
  const apply = (fn: (d: DonneesTranches) => DonneesTranches) => onFeeDistributionChange(JSON.stringify(fn(donnees)));
  const { add, more } = feeToolbarEntries({ t, donnees, apply, onAddMission, onLoadMop });
  const select = (entry: { onClick: () => void }) => entry.onClick();
  const decimalsId = React.useId();

  return (
    <div role="toolbar" aria-label={t('proposals_section_fee_distribution')} className="flex items-center gap-2 flex-wrap">
      <label
        htmlFor={decimalsId}
        className="inline-flex items-center gap-2 h-8 pointer-coarse:h-11 px-2.5 rounded-[var(--tblr-radius)] border border-[var(--tblr-border)] bg-[var(--tblr-surface)] text-[0.8125rem] text-[var(--tblr-muted)]"
        title={t('fee_toolbar_decimals_hint')}
      >
        {t('prop_f_decimals')}
        <input
          id={decimalsId}
          type="number" min={0} max={4}
          value={(typeof decimals === 'number' && isNaN(decimals)) ? '' : (decimals ?? '')}
          onChange={e => onDecimalsChange(Number(e.target.value))}
          className="w-8 bg-transparent font-semibold text-[var(--tblr-text)] outline-none text-right"
        />
      </label>
      <ToolbarMenu
        entries={add}
        onSelect={select}
        ariaLabel={t('fee_toolbar_add')}
        triggerClassName={toolbarButtonClass({ accent: true })}
        trigger={<><IconPlus size={16} aria-hidden /> {t('fee_toolbar_add')} <IconChevronDown size={14} aria-hidden /></>}
      />
      <button type="button" onClick={onExportXlsx} className={toolbarButtonClass()}>
        <IconFileSpreadsheet size={16} aria-hidden /> {t('proposals_export_xlsx')}
      </button>
      <ToolbarMenu
        entries={more}
        onSelect={select}
        align="end"
        ariaLabel={t('fee_toolbar_more')}
        title={t('fee_toolbar_more')}
        triggerClassName={toolbarButtonClass({ iconOnly: true })}
        trigger={<IconDots size={16} aria-hidden />}
      />
    </div>
  );
}
