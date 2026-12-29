// Navigation de la fiche affaire : dix-huit onglets regroupés par famille.
//
// L'inspiration rejoint la famille Études sans ajouter une famille principale.
// Les missions de chantier restent regroupées pour préserver une barre compacte.
// Les identifiants historiques et leurs liens `?tab=` restent inchangés ; seul
// INSPIRATION et NOTICES s'ajoutent sous Études.

export type ProjectTabId =
  | 'INFOS' | 'TACHES' | 'HONOS' | 'INSPIRATION' | 'TABLEAU' | 'DIAG' | 'CT' | 'CSPS' | 'PRO' | 'NOTICES' | 'ACT'
  | 'VISA' | 'DET' | 'RDT' | 'AOR' | 'GPA' | 'DOCS' | 'CORRESPONDANCE';

export type ProjectTabGroupId =
  | 'INFOS' | 'TACHES' | 'HONOS' | 'ETUDES' | 'CONSULTATION' | 'CHANTIER' | 'DOCUMENTS' | 'CORRESPONDANCE';

export interface ProjectTabGroup {
  id: ProjectTabGroupId;
  tabs: ProjectTabId[];
}

export const PROJECT_TAB_GROUPS: readonly ProjectTabGroup[] = [
  { id: 'INFOS', tabs: ['INFOS'] },
  // Hors du filtre chantier : des tâches existent dès la phase études.
  { id: 'TACHES', tabs: ['TACHES'] },
  { id: 'HONOS', tabs: ['HONOS'] },
  { id: 'ETUDES', tabs: ['INSPIRATION', 'TABLEAU', 'DIAG', 'CT', 'CSPS', 'PRO', 'NOTICES'] },
  { id: 'CONSULTATION', tabs: ['ACT'] },
  { id: 'CHANTIER', tabs: ['VISA', 'DET', 'RDT', 'AOR', 'GPA'] },
  // Les documents de l'affaire (vue simple par phase) : la vue GED générale vit sur /documents.
  { id: 'DOCUMENTS', tabs: ['DOCS'] },
  { id: 'CORRESPONDANCE', tabs: ['CORRESPONDANCE'] },
];

/** Onglets qui n'existent qu'en mission chantier (`project.is_chantier`). */
export const CHANTIER_ONLY_TABS: readonly ProjectTabId[] = ['ACT', 'VISA', 'DET', 'RDT', 'AOR', 'GPA'];

/** Onglets nommés par un vrai sigle de mission ; INSPIRATION, TABLEAU et NOTICES sont des mots entiers. */
const MISSION_CODES = new Set<string>(['DIAG', 'CT', 'CSPS', 'PRO', 'ACT', 'VISA', 'DET', 'RDT', 'AOR', 'GPA']);

export function isMissionCode(tab: string): boolean {
  return MISSION_CODES.has(tab);
}

export const DEFAULT_PROJECT_TAB: ProjectTabId = 'INFOS';

const ALL_TABS = new Set<string>(PROJECT_TAB_GROUPS.flatMap(g => g.tabs));

export function isProjectTab(id: string | null | undefined): id is ProjectTabId {
  return !!id && ALL_TABS.has(id);
}

export function groupOfTab(tab: string): ProjectTabGroup | undefined {
  return PROJECT_TAB_GROUPS.find(g => (g.tabs as string[]).includes(tab));
}

/** Section courante en clair, pour le fil d'Ariane : « Honoraires », « Chantier · DET », « Études · Notices ». */
export function projectSectionLabel(tab: string | null | undefined, t: (key: string) => string): string {
  const id = isProjectTab(tab) ? tab : DEFAULT_PROJECT_TAB;
  const group = groupOfTab(id)!;
  const groupLabel = t(`project_tab_group_${group.id.toLowerCase()}`);
  if (group.tabs.length === 1) return groupLabel;
  return `${groupLabel} · ${isMissionCode(id) ? id : t(`project_tab_short_${id.toLowerCase()}`)}`;
}

/**
 * Les familles à afficher, chacune réduite à ses onglets visibles. Une
 * famille sans onglet visible disparaît, plutôt que de mener à un écran vide.
 */
export function visibleTabGroups(isVisible: (tab: ProjectTabId) => boolean): ProjectTabGroup[] {
  return PROJECT_TAB_GROUPS
    .map(g => ({ id: g.id, tabs: g.tabs.filter(isVisible) }))
    .filter(g => g.tabs.length > 0);
}

/**
 * Onglet ouvert quand on choisit une famille : celui qu'on y consulte déjà,
 * à défaut le dernier consulté dans cette famille (revenir au chantier rouvre
 * la DET qu'on venait de quitter), sinon le premier de la famille.
 */
export function tabForGroup(group: ProjectTabGroup, currentTab: string, lastVisited?: string): ProjectTabId {
  const tabs = group.tabs as string[];
  if (tabs.includes(currentTab)) return currentTab as ProjectTabId;
  if (lastVisited && tabs.includes(lastVisited)) return lastVisited as ProjectTabId;
  return group.tabs[0];
}
