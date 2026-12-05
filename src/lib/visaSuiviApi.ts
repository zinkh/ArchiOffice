// Client du suivi VISA (server/routes/visaSuivi.ts et visaSuiviImport.ts) : types des fiches et
// des lignes, et un appel par route. Les erreurs gardent le message du serveur, déjà en français.
import { apiFetch } from './api';
import type { VisaEtat, VisaDocType } from './visaSuivi';

export interface LigneVisa {
  id: string;
  visa_id: string;
  type: VisaDocType;
  designation: string;
  emetteur: string | null;
  indice: string | null;
  date_document: string | null;
  date_reception: string | null;
  nb_exemplaires: number | null;
  etat: VisaEtat;
  observations: string | null;
  document_id: string | null;
  suite_key: string;
  position: number;
}

export interface FicheVisa {
  id: string;
  project_id: string;
  title: string;
  date: string;
  status: 'pending' | 'approved' | 'commented' | 'rejected';
  comments: string | null;
  lot_id: string | null;
  entreprise_nom: string | null;
  entreprise_key: string | null;
  contact_id: string | null;
  numero_envoi: number | null;
  date_reception: string | null;
  date_visa: string | null;
  document_url: string | null;
  lignes: LigneVisa[];
}

export interface AFournir { id: string; lot_id: string; designation: string; type: VisaDocType; position: number }

export interface LigneRecapVisa extends LigneVisa {
  lot_id: string | null;
  entreprise_key: string | null;
  entreprise_nom: string | null;
  numero_envoi: number | null;
}

export interface RecapVisa {
  lignes: LigneRecapVisa[];
  indicateurs: Record<VisaEtat | 'total', number>;
  lots: { id: string; lot_number: string; lot_title: string }[];
  entreprises: { key: string; nom: string }[];
}

export interface FiltresRecapVisa { lot_id?: string; entreprise_key?: string; etat?: string; du?: string; au?: string; historique?: boolean }

export type EntreeLigne = Partial<Omit<LigneVisa, 'id' | 'visa_id' | 'suite_key' | 'position' | 'document_id'>> & { designation: string };

const racine = (projectId: string) => `/api/projects/${encodeURIComponent(projectId)}/visa-suivi`;
const json = (method: string, corps?: unknown): RequestInit => ({ method, ...(corps === undefined ? {} : { body: JSON.stringify(corps) }) });

export const visaSuiviApi = {
  charger: (p: string) => apiFetch<{ fiches: FicheVisa[]; a_fournir: AFournir[] }>(racine(p)),
  creerFiche: (p: string, corps: { lot_id: string; contact_id?: string; entreprise_nom?: string; date_reception?: string | null; comments?: string; lignes?: EntreeLigne[] }) =>
    apiFetch<FicheVisa>(`${racine(p)}/fiches`, json('POST', corps)),
  majFiche: (p: string, id: string, corps: Partial<Pick<FicheVisa, 'title' | 'comments' | 'date_reception' | 'date_visa'>>) =>
    apiFetch<FicheVisa>(`${racine(p)}/fiches/${id}`, json('PUT', corps)),
  supprimerFiche: (p: string, id: string) => apiFetch<{ success: boolean }>(`${racine(p)}/fiches/${id}`, json('DELETE')),
  ajouterLignes: (p: string, id: string, lignes: EntreeLigne[]) =>
    apiFetch<{ lignes: LigneVisa[]; status: string }>(`${racine(p)}/fiches/${id}/lignes`, json('POST', { lignes })),
  nouvelIndice: (p: string, ligneId: string, corps: { indice?: string | null; date_reception?: string | null; nb_exemplaires?: number | null; observations?: string | null }) =>
    apiFetch<{ ligne: LigneVisa; status: string }>(`${racine(p)}/lignes/${ligneId}/indice`, json('POST', corps)),
  majLigne: (p: string, ligneId: string, corps: Partial<EntreeLigne> & { document_id?: string | null }) =>
    apiFetch<LigneVisa>(`${racine(p)}/lignes/${ligneId}`, json('PUT', corps)),
  supprimerLigne: (p: string, ligneId: string) => apiFetch<{ success: boolean }>(`${racine(p)}/lignes/${ligneId}`, json('DELETE')),
  appliquerEtat: (p: string, ficheId: string, ligneIds: string[], etat: VisaEtat) =>
    apiFetch<{ mises_a_jour: number; status: string }>(`${racine(p)}/fiches/${ficheId}/etat`, json('POST', { ligne_ids: ligneIds, etat })),
  recap: (p: string, f: FiltresRecapVisa = {}) => {
    const q = new URLSearchParams();
    if (f.lot_id) q.set('lot_id', f.lot_id);
    if (f.entreprise_key) q.set('entreprise_key', f.entreprise_key);
    if (f.etat) q.set('etat', f.etat);
    if (f.du) q.set('du', f.du);
    if (f.au) q.set('au', f.au);
    if (f.historique) q.set('historique', '1');
    const s = q.toString();
    return apiFetch<RecapVisa>(`${racine(p)}/recap${s ? `?${s}` : ''}`);
  },
  ajouterAFournir: (p: string, corps: { lot_id: string; designation: string; type?: VisaDocType }) =>
    apiFetch<AFournir>(`${racine(p)}/a-fournir`, json('POST', corps)),
  supprimerAFournir: (p: string, id: string) => apiFetch<{ success: boolean }>(`${racine(p)}/a-fournir/${id}`, json('DELETE')),
  apercuImport: (p: string, corps: unknown) => apiFetch<any>(`${racine(p)}/import/preview`, json('POST', corps)),
  importer: (p: string, corps: unknown) => apiFetch<any>(`${racine(p)}/import/commit`, json('POST', corps)),
};
