// Ouvrages exécutés extraits des DOE : proposés par l'IA, relus et validés par une personne, puis liés à la
// bibliothèque d'ouvrages. Un geste réussi relit la liste.
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch } from '../lib/api';
import type { ComposanteDoe } from '../lib/doeAtelier';
import type { StatutOuvrage } from '../lib/doeOuvrages';

export interface OuvrageVue {
  id: string;
  document_id: string | null;
  entreprise_key: string;
  entreprise_nom: string | null;
  designation: string;
  unite: string | null;
  quantite: number | null;
  localisation: string | null;
  marque: string | null;
  reference: string | null;
  caracteristiques: string | null;
  garantie: string | null;
  source_page: string | null;
  statut: StatutOuvrage;
  article_id: string | null;
  article_designation: string | null;
  suggestions: Array<{ id: string; designation: string; score: number }>;
}

export type ModeValidation = 'seul' | 'lier' | 'creer';

/** Composition proposée pour un fichier : à relire puis à enregistrer, jamais enregistrée d'office. */
export const proposerComposition = (documentId: string) =>
  apiFetch<{ composition: ComposanteDoe[]; pages: number; lecture: 'texte' | 'ocr' }>(
    `/api/doe/documents/${encodeURIComponent(documentId)}/composition/proposer`, { method: 'POST', body: JSON.stringify({}) });

export function useDoeOuvrages(projectId: string) {
  const base = `/api/projects/${encodeURIComponent(projectId)}/doe/ouvrages`;
  const [ouvrages, setOuvrages] = useState<OuvrageVue[]>([]);
  const [disponible, setDisponible] = useState(true);
  const sequence = useRef(0);

  const recharger = useCallback(async () => {
    const numero = ++sequence.current;
    try {
      const lu = await apiFetch<{ disponible: boolean; ouvrages: OuvrageVue[] }>(base);
      if (numero === sequence.current) { setOuvrages(lu.ouvrages); setDisponible(lu.disponible); }
    } catch { /* la liste reste celle d'avant : l'atelier ne dépend pas de cette lecture */ }
  }, [base]);

  useEffect(() => { if (projectId) void recharger(); }, [projectId, recharger]);

  const geste = useCallback(async <T,>(action: () => Promise<T>): Promise<T> => {
    try { return await action(); } finally { await recharger(); }
  }, [recharger]);

  return {
    ouvrages, disponible, recharger,
    extraire: (documentId: string) =>
      geste(() => apiFetch<{ propose: number; pages: number; lecture: 'texte' | 'ocr' }>(`${base}/extraire`, { method: 'POST', body: JSON.stringify({ document_id: documentId }) })),
    modifier: (id: string, maj: Partial<Pick<OuvrageVue, 'designation' | 'unite' | 'quantite' | 'localisation' | 'marque' | 'reference' | 'caracteristiques' | 'garantie'>>) =>
      geste(() => apiFetch(`/api/doe/ouvrages/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(maj) })),
    valider: (id: string, mode: ModeValidation, articleId?: string) =>
      geste(() => apiFetch(`/api/doe/ouvrages/${encodeURIComponent(id)}/valider`, { method: 'POST', body: JSON.stringify({ mode, article_id: articleId }) })),
    rejeter: (id: string) =>
      geste(() => apiFetch(`/api/doe/ouvrages/${encodeURIComponent(id)}/rejeter`, { method: 'POST', body: JSON.stringify({}) })),
  };
}

export type DoeOuvragesApi = ReturnType<typeof useDoeOuvrages>;
