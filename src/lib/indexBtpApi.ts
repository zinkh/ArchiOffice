// Client des index BTP de l'INSEE (server/routes/indexBtp.ts). Les erreurs
// gardent le message du serveur, déjà en français.
import type { ValeurIndex } from './revisionPrix';

export interface SerieIndexBtp {
  code: string;
  famille: 'BT' | 'TP' | 'divers';
  libelle: string;
  idbank: string | null;
  arretee: boolean;
  derniere_periode: string | null;
}

export interface JournalSyncIndex {
  started_at: string;
  finished_at: string | null;
  ok: boolean | null;
  nb_nouvelles: number;
  nb_revisees: number;
  derniere_periode: string | null;
  erreur: string | null;
}

export interface CatalogueIndexBtp {
  series: SerieIndexBtp[];
  derniere_sync: JournalSyncIndex | null;
  derniere_sync_reussie: JournalSyncIndex | null;
}

export interface ValeurIndexBtp extends ValeurIndex {
  valeur_precedente: number | null;
  revise_le: string | null;
}

export interface BilanSyncIndex {
  ok: boolean;
  nb_nouvelles: number;
  nb_revisees: number;
  derniere_periode: string | null;
  erreur?: string;
}

// Import différé : le client HTTP tire le client Supabase, que les écrans de
// situation (et leurs tests) n'ont pas à charger avant le premier appel.
const apiFetch = async <T>(url: string, options?: RequestInit): Promise<T> =>
  (await import('./api')).apiFetch<T>(url, options);

export const indexBtpApi = {
  catalogue: () => apiFetch<CatalogueIndexBtp>('/api/index-btp/series'),
  valeurs: (codes: string[], depuis?: string) => {
    const q = new URLSearchParams({ codes: codes.join(',') });
    if (depuis) q.set('depuis', depuis);
    return apiFetch<ValeurIndexBtp[]>(`/api/index-btp/valeurs?${q.toString()}`);
  },
  synchroniser: () => apiFetch<BilanSyncIndex>('/api/index-btp/sync', { method: 'POST' }),
};
