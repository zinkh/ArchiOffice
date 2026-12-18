// Client des routes /api/document_models (server/routes/documentModels.ts).
import { apiFetch } from './api';
import type { BaseModele, ConfigFacture, DocumentModel, TypeModele } from './documentModels';

export const listerModeles = (type?: TypeModele): Promise<DocumentModel[]> =>
  apiFetch<DocumentModel[]>(`/api/document_models${type ? `?type=${encodeURIComponent(type)}` : ''}`);

export const creerModele = (corps: { type: TypeModele; base: BaseModele; nom: string; config?: ConfigFacture }): Promise<DocumentModel> =>
  apiFetch<DocumentModel>('/api/document_models', { method: 'POST', body: JSON.stringify(corps) });

/** Enregistre un modèle ; `revision` est celle lue (409 DOC_STALE si quelqu'un l'a modifié entre-temps). */
export const modifierModele = (id: string, corps: { nom?: string; config?: ConfigFacture; revision: number }): Promise<DocumentModel> =>
  apiFetch<DocumentModel>(`/api/document_models/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(corps) });

export const dupliquerModele = (id: string): Promise<DocumentModel> =>
  apiFetch<DocumentModel>(`/api/document_models/${encodeURIComponent(id)}/duplicate`, { method: 'POST' });

export const supprimerModele = (id: string): Promise<{ success: boolean }> =>
  apiFetch(`/api/document_models/${encodeURIComponent(id)}`, { method: 'DELETE' });

/** Désigne le modèle par défaut d'un type ; null rétablit le modèle standard. */
export const definirModeleParDefaut = (type: TypeModele, id: string | null): Promise<{ success: boolean }> =>
  apiFetch(`/api/document_models/defaut/${encodeURIComponent(type)}`, { method: 'PUT', body: JSON.stringify({ id }) });
