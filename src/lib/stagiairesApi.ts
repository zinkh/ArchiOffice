// Client du suivi des stagiaires (server/routes/stagiaires.ts) : types des fiches et un appel par route.
// Les erreurs gardent le message du serveur, déjà en français.
import { apiFetch } from './api';
import type { ResultatStage, StatutStage } from './stagiaireGratification';

/** Ce que l'écran écrit : le nom, l'e-mail et le téléphone viennent du contact, jamais de ce corps. */
export interface StagiaireEntree {
  contact_id: string;
  tuteur_id: string | null;
  ecole: string | null;
  formation: string | null;
  niveau: string | null;
  mission: string | null;
  date_naissance: string | null;
  date_debut: string;
  date_fin: string;
  heures_par_semaine: number;
  jours_absence: number;
  gratification_mensuelle: number | null;
  interrompu: boolean;
  date_interruption: string | null;
  notes: string | null;
}

export interface Stagiaire extends StagiaireEntree {
  id: string;
  prenom: string;
  nom: string;
  email: string | null;
  telephone: string | null;
  /** Le contact a été supprimé : la fiche garde l'instantané de ses coordonnées. */
  contact_supprime: boolean;
  statut: StatutStage;
  jours_avant_fin: number;
  calcul: ResultatStage;
  created_at?: string;
}

const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });

export const stagiairesApi = {
  lister: () => apiFetch<Stagiaire[]>('/api/stagiaires'),
  creer: (corps: StagiaireEntree) => apiFetch<Stagiaire>('/api/stagiaires', json('POST', corps)),
  modifier: (id: string, corps: Partial<StagiaireEntree>) => apiFetch<Stagiaire>(`/api/stagiaires/${encodeURIComponent(id)}`, json('PUT', corps)),
  supprimer: (id: string) => apiFetch<{ success: boolean }>(`/api/stagiaires/${encodeURIComponent(id)}`, { method: 'DELETE' }),
};

/** Nom affiché d'un stagiaire : « Prénom NOM ». */
export const nomComplet = (s: Pick<Stagiaire, 'prenom' | 'nom'>): string => [s.prenom, s.nom].filter(Boolean).join(' ');
