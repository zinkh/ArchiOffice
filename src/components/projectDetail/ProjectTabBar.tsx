import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import {
  IconInfoCircle, IconChecklist, IconReceipt2, IconFileDescription, IconUsersGroup,
  IconBuildingFactory2, IconMail, IconChevronDown, IconFolders,
} from '@tabler/icons-react';
import { FolderTabs, type FolderTabItem } from '../ui/FolderTabs';
import { CountBadge, type CountBadgeData } from '../ui/CountBadge';
import { BottomSheet, SheetOption } from '../ui/BottomSheet';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { cn } from '../../lib/utils';
import { navigateTabList } from '../../lib/tabListNavigation';
import { useHorizontalScrollHints } from '../../hooks/useHorizontalScrollHints';
import {
  CHANTIER_ONLY_TABS, groupOfTab, isMissionCode, tabForGroup, visibleTabGroups,
  type ProjectTabGroupId, type ProjectTabId,
} from '../../lib/projectTabs';
import { OPEN_ITEM_TAB, OPEN_ITEM_TONE, type OpenItemType } from '../../lib/openItems';

interface ProjectTabBarProps {
  activeTab: string;
  panelId?: string;
  onChange: (tab: ProjectTabId) => void;
  isChantier: boolean;
  /** Visibilité et repère « hors mission » des onglets gouvernés par le contrat MOE. */
  chantierTabState: Record<string, { visible: boolean; horsMission: boolean } | undefined>;
  /** Contenu à droite du sélecteur sur téléphone (état d'enregistrement). */
  mobileTrailing?: React.ReactNode;
  /**
   * Sur téléphone, élément du fil d'Ariane où déposer le sélecteur, sous forme compacte. Absent (affaire partagée),
   * le sélecteur garde sa propre ligne, pleine largeur.
   */
  mobileSlot?: HTMLElement | null;
  /**
   * Visibilité imposée par l'appelant, en plus de la règle chantier : la fiche d'un confrère
   * invité ne montre que les ateliers que le cabinet lui a accordés.
   */
  isTabVisible?: (tab: ProjectTabId) => boolean;
  /** Éléments à résoudre selon la phase en cours, en pastille sur l'onglet concerné et sa famille. */
  openItems?: { type: OpenItemType; count: number } | null;
  /** Marge à droite de la bande (ordinateur), quand l'appelant y pose un bouton. */
  stripClassName?: string;
}

const GROUP_ICONS: Record<ProjectTabGroupId, React.ElementType> = {
  INFOS: IconInfoCircle,
  TACHES: IconChecklist,
  HONOS: IconReceipt2,
  ETUDES: IconFileDescription,
  CONSULTATION: IconUsersGroup,
  CHANTIER: IconBuildingFactory2,
  DOCUMENTS: IconFolders,
  CORRESPONDANCE: IconMail,
};

/** Sous-onglets dont le sigle suffit : pas d'intitulé long à côté (il reste en infobulle). */
const ONGLETS_SANS_INTITULE = new Set(['INSPIRATION', 'TABLEAU', 'DIAG', 'CT', 'CSPS', 'PRO', 'NOTICES']);

/** Sigle de mission MOP accolé au nom de famille, là où une seule mission la compose. */
const GROUP_HINTS: Partial<Record<ProjectTabGroupId, string>> = { ETUDES: 'ESQ–PRO', CONSULTATION: 'ACT' };

/**
 * Barre d'onglets de la fiche affaire : au plus sept familles au premier
 * niveau. Les inspirations, le PRO et les notices vivent sous « Études » ; les missions de
 * chantier (VISA, DET, RDT, AOR) vivent sous « Chantier ».
 */
export function ProjectTabBar({ activeTab, onChange, isChantier, chantierTabState, mobileTrailing, mobileSlot, panelId, isTabVisible, openItems, stripClassName }: ProjectTabBarProps) {
  const { t } = useTranslation();
  // Sous 768 px, deux barres défilantes cédaient la place au contenu et
  // tronquaient leurs libellés : un seul sélecteur ouvre une feuille en liste.
  const isDesktop = useMediaQuery('(min-width: 768px)');
  const [sheetOpen, setSheetOpen] = useState(false);
  // Dernier onglet consulté dans chaque famille : revenir au chantier rouvre
  // la mission qu'on venait de quitter plutôt que la première.
  const lastTabByGroup = useRef<Partial<Record<ProjectTabGroupId, ProjectTabId>>>({});
  const subTabsRef = useHorizontalScrollHints<HTMLDivElement>('[aria-selected="true"]', `${activeTab}:${openItems?.count ?? 0}`);

  const isVisible = (tab: ProjectTabId) =>
    (isTabVisible ? isTabVisible(tab) : true)
    && !(CHANTIER_ONLY_TABS.includes(tab) && (!isChantier || chantierTabState[tab]?.visible === false));
  const groups = visibleTabGroups(isVisible);
  const activeGroup = groupOfTab(activeTab);
  useEffect(() => {
    const group = groupOfTab(activeTab);
    if (group) lastTabByGroup.current[group.id] = activeTab as ProjectTabId;
  }, [activeTab]);
  const activeVisibleGroup = groups.find(g => g.id === activeGroup?.id);

  const horsMission = (tab: string) => !!chantierTabState[tab]?.horsMission;
  const horsMissionLabel = t('project_tab_hors_mission');

  // Rien à résoudre : pas de pastille, plutôt qu'un zéro coloré.
  const openCount: CountBadgeData | undefined = openItems && openItems.count > 0 ? {
    value: openItems.count,
    label: t(`project_tab_open_${openItems.type}`, { count: openItems.count }),
    tone: OPEN_ITEM_TONE[openItems.type],
  } : undefined;
  const countOf = (tab: string) => (openItems && tab === OPEN_ITEM_TAB[openItems.type] ? openCount : undefined);

  const groupItems: FolderTabItem[] = groups.map(g => ({
    id: g.id,
    label: t(`project_tab_group_${g.id.toLowerCase()}`),
    icon: GROUP_ICONS[g.id],
    hint: GROUP_HINTS[g.id],
    count: g.tabs.map(countOf).find(Boolean),
    title: g.tabs.length === 1 ? t(`project_tab_title_${g.tabs[0].toLowerCase()}`) : undefined,
    // Une famille entière hors mission le dit au premier niveau ; sinon le
    // repère reste sur la mission concernée, au second niveau.
    badge: g.tabs.every(horsMission) ? horsMissionLabel : undefined,
  }));

  const selectGroup = (groupId: string) => {
    const group = groups.find(g => g.id === groupId);
    if (!group) return;
    onChange(tabForGroup(group, activeTab, lastTabByGroup.current[group.id]));
  };

  if (!isDesktop) {
    const currentGroup = activeVisibleGroup ?? groups[0];
    const CurrentIcon = currentGroup ? GROUP_ICONS[currentGroup.id] : IconInfoCircle;
    const currentGroupLabel = currentGroup ? t(`project_tab_group_${currentGroup.id.toLowerCase()}`) : '';
    const showMission = !!currentGroup && currentGroup.tabs.length > 1 && !!activeGroup && (currentGroup.tabs as string[]).includes(activeTab);
    const shortTitle = (tab: string) => t(`project_tab_short_${tab.toLowerCase()}`);
    const currentMission = isMissionCode(activeTab) ? activeTab : shortTitle(activeTab);
    const currentLabel = showMission ? `${currentGroupLabel} · ${currentMission}` : currentGroupLabel;
    const choose = (tab: ProjectTabId) => { setSheetOpen(false); onChange(tab); };

    const sheet = (
      <BottomSheet open={sheetOpen} onClose={() => setSheetOpen(false)} title={t('project_tab_picker_title')}>
        {groups.map(g => {
          const Icon = GROUP_ICONS[g.id];
          const groupLabel = t(`project_tab_group_${g.id.toLowerCase()}`);
          if (g.tabs.length === 1) {
            return (
              <SheetOption
                key={g.id}
                selected={g.tabs[0] === activeTab}
                onSelect={() => choose(g.tabs[0])}
                trailing={(horsMission(g.tabs[0]) || countOf(g.tabs[0])) ? (
                  <span className="flex items-center gap-2">
                    {countOf(g.tabs[0]) && <CountBadge {...countOf(g.tabs[0])!} />}
                    {horsMission(g.tabs[0]) && <span className="text-[0.6875rem] font-semibold">{horsMissionLabel}</span>}
                  </span>
                ) : undefined}
              >
                <Icon size={18} aria-hidden className="shrink-0" />
                {groupLabel}
              </SheetOption>
            );
          }
          return (
            <div key={g.id} role="group" aria-label={groupLabel} className="py-1">
              <div className="flex items-center gap-3 px-3 pt-2 pb-1 text-[0.6875rem] font-bold uppercase tracking-wider" style={{ color: 'var(--tblr-muted)' }}>
                <Icon size={18} aria-hidden className="shrink-0" />
                {groupLabel}
              </div>
              {g.tabs.map(tab => (
                <SheetOption
                  key={tab}
                  indent
                  selected={tab === activeTab}
                  onSelect={() => choose(tab)}
                  trailing={(isMissionCode(tab) || horsMission(tab) || countOf(tab)) ? (
                    <span className="flex items-center gap-2">
                      {countOf(tab) && <CountBadge {...countOf(tab)!} />}
                      {horsMission(tab) && <span className="text-[0.6875rem] font-semibold">{horsMissionLabel}</span>}
                      {isMissionCode(tab) && <span style={{ color: 'var(--tblr-muted)' }}>{tab}</span>}
                    </span>
                  ) : undefined}
                >
                  {/* Même police et même taille que les autres rangées ; un intitulé long passe à la ligne. */}
                  <span className="min-w-0">{shortTitle(tab)}</span>
                </SheetOption>
              ))}
            </div>
          );
        })}
      </BottomSheet>
    );

    if (mobileSlot) {
      return (
        <>
          {createPortal(
            <>
              <button
                type="button"
                aria-haspopup="dialog"
                aria-expanded={sheetOpen}
                aria-current="page"
                aria-label={[t('project_tab_picker_open', { current: currentLabel }), countOf(activeTab)?.label].filter(Boolean).join(', ')}
                onClick={() => setSheetOpen(true)}
                className="min-h-11 min-w-0 inline-flex items-center gap-1 rounded font-semibold outline-none focus-visible:ring-2 focus-visible:ring-[var(--tblr-primary)]"
                style={{ color: 'var(--tblr-primary)' }}
              >
                <span className="truncate">{currentLabel}</span>
                {countOf(activeTab) && <CountBadge {...countOf(activeTab)!} />}
                <IconChevronDown size={14} aria-hidden className="shrink-0" />
              </button>
              {mobileTrailing}
            </>,
            mobileSlot,
          )}
          {sheet}
        </>
      );
    }

    return (
      <div className="flex items-center gap-2">
        <button
          type="button"
          aria-haspopup="dialog"
          aria-expanded={sheetOpen}
          aria-label={[t('project_tab_picker_open', { current: currentLabel }), countOf(activeTab)?.label].filter(Boolean).join(', ')}
          onClick={() => setSheetOpen(true)}
          className="min-h-11 min-w-0 flex-1 inline-flex items-center gap-2 rounded-lg border px-3 text-left text-[0.9375rem] font-semibold outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
          style={{ background: 'var(--tblr-surface)', borderColor: 'var(--tblr-border)', color: 'var(--tblr-text)' }}
        >
          <CurrentIcon size={18} aria-hidden className="shrink-0" style={{ color: 'var(--tblr-primary)' }} />
          <span className="shrink-0">{currentGroupLabel}</span>
          {showMission && (
            <span className="truncate min-w-0 font-medium" style={{ color: 'var(--tblr-muted)' }}>· {currentMission}</span>
          )}
          {countOf(activeTab) && <CountBadge {...countOf(activeTab)!} />}
          {currentGroup && horsMission(activeTab) && (
            <span className="px-1.5 py-0.5 rounded text-[0.6875rem] font-semibold shrink-0" style={{ background: 'var(--tblr-surface-2)', color: 'var(--tblr-muted)' }}>
              {horsMissionLabel}
            </span>
          )}
          <IconChevronDown size={16} aria-hidden className="ml-auto shrink-0" style={{ color: 'var(--tblr-muted)' }} />
        </button>
        {mobileTrailing}
        {sheet}
      </div>
    );
  }

  return (
    <div>
      <FolderTabs
        className={stripClassName}
        panelId={panelId}
        ariaLabel={t('project_tab_bar_label')}
        activeId={activeGroup?.id ?? ''}
        onChange={selectGroup}
        tabs={groupItems}
      />
      {activeVisibleGroup && activeVisibleGroup.tabs.length > 1 && (
        <div
          ref={subTabsRef}
          role="tablist"
          onKeyDown={e => navigateTabList(e, activeVisibleGroup.tabs, activeTab, tab => onChange(tab as ProjectTabId))}
          aria-label={t(`project_tab_group_${activeVisibleGroup.id.toLowerCase()}`)}
          className="scroll-fade-x flex items-center gap-1 overflow-x-auto max-w-full px-4 pt-1 border-b"
          style={{ borderColor: 'var(--tblr-border)', background: 'var(--tblr-surface)' }}
        >
          {activeVisibleGroup.tabs.map(tab => {
            const isActive = tab === activeTab;
            return (
              <button
                key={tab}
                type="button"
                role="tab"
                aria-selected={isActive}
                aria-controls={panelId}
                aria-label={[t(`project_tab_title_${tab.toLowerCase()}`), countOf(tab)?.label].filter(Boolean).join(', ')}
                tabIndex={isActive ? 0 : -1}
                onClick={() => onChange(tab)}
                title={t(`project_tab_title_${tab.toLowerCase()}`)}
                className={cn(
                  '-mb-px flex items-baseline gap-1.5 px-3 py-2 border-b-2 whitespace-nowrap shrink-0 transition-colors text-[0.8125rem]',
                  isActive ? 'font-semibold' : 'font-medium hover:text-[var(--tblr-text)]',
                )}
                style={{
                  borderColor: isActive ? 'var(--tblr-primary)' : 'transparent',
                  color: isActive ? 'var(--tblr-text)' : 'var(--tblr-muted)',
                }}
              >
                <span className="font-bold">{tab}</span>
                {!ONGLETS_SANS_INTITULE.has(tab) && <span className="hidden md:inline">{t(`project_tab_title_${tab.toLowerCase()}`)}</span>}
                {countOf(tab) && <span className="self-center"><CountBadge {...countOf(tab)!} /></span>}
                {horsMission(tab) && (
                  <span
                    className="px-1.5 py-0.5 rounded text-[0.6875rem] font-semibold"
                    style={{ background: 'var(--tblr-surface-2)', color: 'var(--tblr-muted)' }}
                  >
                    {horsMissionLabel}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
