// Client du journal des décisions ACT et des listings de titulaires (server/routes/actJournal.ts et
// server/routes/accordCadreListings.ts). L'auteur et la date d'une décision viennent TOUJOURS de la réponse du serveur.
import { apiFetch } from './api';
import type { TypeJournal } from './actRegularite';

export interface EntreeJournal {
  id: string;
  type: TypeJournal;
  lot_id: string | null;
  entreprise_id: string | null;
  offre_id: string | null;
  objet: string | null;
  motif: string;
  auteur_nom: string;
  created_at: string;
}

export interface DecisionAJournaliser {
  type: TypeJournal;
  lot_id?: string;
  entreprise_id?: string;
  offre_id?: string;
  objet?: string;
  motif: string;
  avant?: unknown;
  apres?: unknown;
}

/** Journalise d'abord : si cet appel échoue, la décision n'est PAS appliquée à la consultation. */
export const journaliserDecision = (projectId: string, decision: DecisionAJournaliser) =>
  apiFetch<EntreeJournal>(`/api/projects/${projectId}/act-journal`, { method: 'POST', body: JSON.stringify(decision) });

export const lireJournal = (projectId: string) => apiFetch<EntreeJournal[]>(`/api/projects/${projectId}/act-journal`);

export interface ListingResume { id: string; nom: string; maitre_ouvrage: string | null; reference: string | null; source_fichier: string | null }
export interface TitulaireStocke { id: string; entreprise_nom: string; siret: string | null; lot: string; secteur: string }
export interface ListingDetail extends ListingResume { titulaires: TitulaireStocke[] }
export interface ApercuListing {
  titulaires: { entreprise_nom: string; siret: string; lot: string; secteur: string; ligne: number }[];
  anomalies: { ligne: number; message: string }[];
}

export const listerListings = () => apiFetch<ListingResume[]>('/api/accord-cadre-listings');
export const lireListingServeur = (id: string) => apiFetch<ListingDetail>(`/api/accord-cadre-listings/${id}`);
export const apercuListing = (lignes: unknown[][]) =>
  apiFetch<ApercuListing>('/api/accord-cadre-listings/preview', { method: 'POST', body: JSON.stringify({ lignes }) });
export const creerListing = (corps: { nom: string; maitre_ouvrage?: string; reference?: string; source_fichier?: string; lignes: unknown[][] }) =>
  apiFetch<{ id: string; nom: string; importes: number; anomalies: ApercuListing['anomalies'] }>(
    '/api/accord-cadre-listings', { method: 'POST', body: JSON.stringify(corps) });
export const ajouterTitulaires = (id: string, lignes: unknown[][]) =>
  apiFetch<{ importes: number; doublons: number; anomalies: ApercuListing['anomalies'] }>(
    `/api/accord-cadre-listings/${id}/titulaires`, { method: 'POST', body: JSON.stringify({ lignes }) });
export const retirerTitulaire = (id: string, titulaireId: string) =>
  apiFetch(`/api/accord-cadre-listings/${id}/titulaires/${titulaireId}`, { method: 'DELETE' });
export const supprimerListing = (id: string) => apiFetch(`/api/accord-cadre-listings/${id}`, { method: 'DELETE' });
