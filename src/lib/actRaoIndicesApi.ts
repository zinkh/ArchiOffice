// Client des indices du RAO (server/routes/actRaoIndices.ts). L'indice, l'auteur et la date viennent TOUJOURS du serveur.
import { apiFetch } from './api';
import type { ComparaisonRao } from './actRaoIndices';

export interface IndiceRao {
  id: string;
  indice: string;
  motif: string;
  diffuse_le: string;
  diffuse_par: string;
}

export interface ComparaisonIndices extends ComparaisonRao {
  de: string;
  /** Une lettre d'indice, ou « travail » pour le RAO de travail. */
  vers: string;
}

const base = (projectId: string) => `/api/projects/${projectId}/act-rao-indices`;

export const lireIndicesRao = (projectId: string) => apiFetch<IndiceRao[]>(base(projectId));

export const diffuserIndiceRao = (projectId: string, motif: string) =>
  apiFetch<IndiceRao>(base(projectId), { method: 'POST', body: JSON.stringify({ motif }) });

export const comparerIndicesRao = (projectId: string, de: string, vers: string) =>
  apiFetch<ComparaisonIndices>(`${base(projectId)}/comparer?de=${encodeURIComponent(de)}&vers=${encodeURIComponent(vers)}`);
