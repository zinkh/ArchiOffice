// Client de l'échéancier des honoraires (server/routes/honorairesEcheances.ts).
import { apiFetch } from './api';
import type { AffaireLue, StatutEcheance } from './honorairesPlanning';
import type { AffairePrevue } from './previsionnelMissions';

export interface EcheanceHonoraires {
  id: string;
  project_id: string;
  mission: string | null;
  libelle: string | null;
  montant_ht: number;
  date_prevue: string;
  statut: StatutEcheance;
  numero_note: string | null;
  notes: string | null;
}

export interface ProjetResume { id: string; name: string; project_code: string | null; reference: string | null }

const URL = '/api/honoraires-echeances';

export const listerEcheances = (from: string, to: string) =>
  apiFetch<{ echeances: EcheanceHonoraires[]; projets: ProjetResume[] }>(`${URL}?from=${from}&to=${to}`);

/** Prévisionnel calculé depuis le planning et la répartition par mission de chaque affaire. */
export const lirePrevisionnel = () =>
  apiFetch<{ affaires: AffairePrevue[]; projets: ProjetResume[] }>('/api/honoraires-previsionnel');

export const creerEcheance = (corps: Partial<EcheanceHonoraires>) =>
  apiFetch<EcheanceHonoraires>(URL, { method: 'POST', body: JSON.stringify(corps) });

export const modifierEcheance = (id: string, corps: Partial<EcheanceHonoraires>) =>
  apiFetch<EcheanceHonoraires>(`${URL}/${id}`, { method: 'PUT', body: JSON.stringify(corps) });

export const supprimerEcheance = (id: string) => apiFetch(`${URL}/${id}`, { method: 'DELETE' });

export interface ApercuImport {
  affaires: { code: string; nom: string; feuille: string | null; nb: number; total: number; project_id: string | null }[];
  projets: ProjetResume[];
}

export const apercuImport = (affaires: AffaireLue[]) =>
  apiFetch<ApercuImport>(`${URL}/import/preview`, { method: 'POST', body: JSON.stringify({ affaires }) });

/** `choix` : indice de l'affaire dans le classeur vers l'identifiant de l'affaire ArchiOffice (null = ignorer). */
export const validerImport = (affaires: AffaireLue[], choix: Record<string, string | null>) =>
  apiFetch<{ crees: number; dejaPresentes: number; ignorees: string[] }>(`${URL}/import/commit`, { method: 'POST', body: JSON.stringify({ affaires, choix }) });
