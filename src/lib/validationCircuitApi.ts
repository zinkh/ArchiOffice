// Client des circuits de validation (server/routes/validationCircuits.ts). Les erreurs gardent le
// message du serveur, déjà en français.
import { apiFetch } from './api';
import type { Decision, DomaineValidation, EtapeActive, GrapheCircuit, RegleEtape, StatutInstance } from './validationCircuit';

export interface CircuitModele {
  id: string;
  domaine: DomaineValidation;
  nom: string;
  description: string | null;
  graphe: GrapheCircuit;
  par_defaut: boolean;
  actif: boolean;
  revision: number;
  erreurs: string[];
}

export interface ActionCircuit {
  id: string;
  node_id: string;
  user_id: string;
  user_nom: string | null;
  decision: Decision;
  commentaire: string | null;
  created_at: string;
}

export interface EtapeEnCours extends EtapeActive {
  libelle: string;
  regle: RegleEtape;
  valideurs: string[];
  echeance: string | null;
  en_retard: boolean;
  peut_decider: boolean;
}

export interface InstanceCircuit {
  id: string;
  circuit_id: string | null;
  circuit_nom: string;
  domaine: DomaineValidation;
  objet_id: string;
  project_id: string;
  graphe: GrapheCircuit;
  valideurs: Record<string, string[]>;
  statut: StatutInstance;
  lance_par: string | null;
  lance_le: string;
  termine_le: string | null;
  approuvees: string[];
  rejetees: string[];
  actives: EtapeEnCours[];
  actions: ActionCircuit[];
}

export interface ResumeCircuit { id: string; objet_id: string; circuit_nom: string; statut: StatutInstance; etapes_actives: string[]; a_moi: boolean }

const json = (method: string, corps?: unknown): RequestInit => ({ method, ...(corps === undefined ? {} : { body: JSON.stringify(corps) }) });
const racine = (p: string) => `/api/projects/${encodeURIComponent(p)}/validations`;

export const circuitsApi = {
  lister: (domaine: DomaineValidation) => apiFetch<CircuitModele[]>(`/api/validation-circuits?domaine=${domaine}`),
  roles: () => apiFetch<{ role: string; membres: number }[]>('/api/validation-circuits/roles'),
  creer: (corps: Partial<CircuitModele>) => apiFetch<CircuitModele>('/api/validation-circuits', json('POST', corps)),
  modifier: (id: string, corps: Partial<CircuitModele>) => apiFetch<CircuitModele>(`/api/validation-circuits/${id}`, json('PUT', corps)),
  supprimer: (id: string) => apiFetch<{ success: boolean }>(`/api/validation-circuits/${id}`, json('DELETE')),

  resumes: (projectId: string, domaine: DomaineValidation) => apiFetch<ResumeCircuit[]>(`${racine(projectId)}?domaine=${domaine}`),
  detail: (projectId: string, domaine: DomaineValidation, objetId: string) =>
    apiFetch<{ courant: InstanceCircuit | null; historique: { id: string; circuit_nom: string; statut: StatutInstance; lance_le: string; termine_le: string | null }[] }>(
      `${racine(projectId)}?domaine=${domaine}&objet_id=${encodeURIComponent(objetId)}`),
  lancer: (projectId: string, corps: { domaine: DomaineValidation; objet_id: string; circuit_id?: string | null }) =>
    apiFetch<InstanceCircuit>(racine(projectId), json('POST', corps)),
  decider: (projectId: string, id: string, corps: { node_id: string; decision: Decision; commentaire?: string | null }) =>
    apiFetch<InstanceCircuit>(`${racine(projectId)}/${id}/decision`, json('POST', corps)),
  annuler: (projectId: string, id: string) => apiFetch<InstanceCircuit>(`${racine(projectId)}/${id}/annuler`, json('POST')),
  relancer: (projectId: string, id: string) => apiFetch<{ relancees: number }>(`${racine(projectId)}/${id}/relancer`, json('POST')),
};
