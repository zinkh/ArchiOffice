// Client des demandes de régularisation d'offres (server/routes/actRegularisations.ts).
// L'auteur, les dates et le TYPE (régularisation ou modification) viennent toujours de la réponse du serveur.
import { apiFetch } from './api';
import type { CodeIrregularite } from './actRegularite';
import type { ElementsOffre, StatutRegularisation, TypeDemande } from './actRegularisation';

export interface DemandeStockee {
  id: string;
  lot_id: string | null;
  entreprise_id: string | null;
  offre_id: string | null;
  type: TypeDemande;
  signalement_code: CodeIrregularite;
  objet: string | null;
  motif: string;
  statut: StatutRegularisation;
  demandee_le: string;
  demande_par: string;
  delai_le: string | null;
  reponse_le: string | null;
  decision_motif: string | null;
  decide_par: string | null;
  decide_le: string | null;
  avant: ElementsOffre | null;
  apres: ElementsOffre | null;
}

export interface NouvelleDemande {
  lot_id?: string;
  entreprise_id?: string;
  offre_id?: string;
  signalement_code: CodeIrregularite;
  objet?: string;
  motif: string;
  delai_le?: string;
}

export interface MiseAJourDemande {
  statut: StatutRegularisation;
  avant?: ElementsOffre;
  apres?: ElementsOffre;
  decision_motif?: string;
}

const base = (projectId: string) => `/api/projects/${projectId}/act-regularisations`;

export const lireRegularisations = (projectId: string) => apiFetch<DemandeStockee[]>(base(projectId));

export const demanderRegularisation = (projectId: string, demande: NouvelleDemande) =>
  apiFetch<DemandeStockee>(base(projectId), { method: 'POST', body: JSON.stringify(demande) });

export const faireAvancerRegularisation = (projectId: string, id: string, maj: MiseAJourDemande) =>
  apiFetch<DemandeStockee>(`${base(projectId)}/${id}`, { method: 'PUT', body: JSON.stringify(maj) });
