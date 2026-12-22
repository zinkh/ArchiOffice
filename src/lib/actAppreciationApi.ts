// Client de la rédaction assistée d'une appréciation (server/routes/actAppreciation.ts). Rend une PROPOSITION : rien n'est écrit.
import { apiFetch } from './api';
import type { DemandeAppreciation } from './actAppreciation';

export interface PropositionAppreciation {
  proposition: string;
  genere_par_ia: true;
}

export const proposerAppreciation = (projectId: string, demande: DemandeAppreciation) =>
  apiFetch<PropositionAppreciation>(`/api/projects/${projectId}/act-appreciation`, { method: 'POST', body: JSON.stringify(demande) });
