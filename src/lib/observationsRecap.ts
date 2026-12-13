// Récapitulatif de fin de chantier : relit TOUTES les observations de l'opération (tous comptes-rendus
// confondus) et produit le PDF compact. Partagé par l'onglet Observations (téléchargement) et l'atelier
// DOE (dépôt dans l'archive du maître d'ouvrage).
import { apiFetch } from './api';
import { groupObservationsByLot } from './observationLots';
import { trierObservations } from './observationOrder';
import { fetchAgencySettings } from './pdfLetterhead';
import type { Observation, ProjectLot } from '../types';
import type { ObservationsExportProject, ObservationsPdf } from './observationsExport';

export async function produireRecapitulatif(
  projectId: string,
  project: ObservationsExportProject,
  opts: { photos?: boolean; onProgress?: (message: string) => void } = {},
): Promise<ObservationsPdf> {
  opts.onProgress?.('Lecture des observations…');
  const [observations, lots, settings, { exportObservationsRecapitulatif }] = await Promise.all([
    apiFetch<Observation[]>(`/api/projects/${encodeURIComponent(projectId)}/observations`),
    apiFetch<ProjectLot[]>(`/api/projects/${encodeURIComponent(projectId)}/lots`).catch(() => [] as ProjectLot[]),
    fetchAgencySettings(),
    import('./observationsExport'),
  ]);
  // Numéro croissant : l'ordre de la vie du chantier, quel que soit le réglage d'affichage.
  const triees = trierObservations(Array.isArray(observations) ? observations : [], 'anciennes');
  const groupes = groupObservationsByLot(triees, Array.isArray(lots) ? lots : []).map(g => ({ label: g.title, items: g.items }));
  return exportObservationsRecapitulatif(groupes, project, settings, { photos: opts.photos, onProgress: opts.onProgress });
}
