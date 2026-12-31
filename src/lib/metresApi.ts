// Client des métrés sur plan (server/routes/metres.ts) et liste des PDF mesurables d'une affaire.
import { apiFetch } from './api';
import type { Annotation, TypeAnnotation } from './metreAnnotations';
import type { Calage, NatureForme, Point, TotauxPoste, TypePoste } from './metreGeometrie';

export interface PageMetre {
  id: string;
  source_type: 'plan' | 'document';
  source_id: string;
  page_number: number;
  nom: string;
  largeur: number;
  hauteur: number;
  calage: Calage | null;
  metres_par_unite: number | null;
  file_url: string | null;
  source_disponible: boolean;
  updated_at: string;
}

export interface PosteMesure extends TotauxPoste {
  id: string;
  numero: number;
  repere: string;
  nom: string;
  type: TypePoste;
  couleur: string;
  hauteur: number | null;
  coefficient: number;
  lot_id?: string | null;
  updated_at: string;
}

export interface FormeMesuree {
  id: string;
  poste_id: string;
  page_id: string;
  nature: NatureForme;
  points: Point[];
  hauteur: number | null;
  libelle: string | null;
  valeur: number | null;
  longueur: number | null;
  updated_at: string;
}

export interface DonneesMetres {
  disponible: boolean;
  pages: PageMetre[];
  postes: PosteMesure[];
  formes: FormeMesuree[];
  annotations?: Annotation[];
}

export type EntreeAnnotation = { page_id: string; type: TypeAnnotation; points: Point[]; texte: string | null; couleur: string };

export interface SourcePdf { type: 'plan' | 'document'; id: string; nom: string; fileUrl: string }

export type EntreePoste = { nom: string; type: TypePoste; couleur: string; hauteur: number | null; coefficient: number; lot_id: string | null };
export interface LotAffaire { id: string; lot_number: string; lot_title: string }
export type EntreeForme = { poste_id: string; page_id: string; nature: NatureForme; points: Point[]; hauteur?: number };

const racine = (projectId: string) => `/api/projects/${encodeURIComponent(projectId)}/metres`;
const envoi = (method: string, corps?: unknown): RequestInit => ({ method, ...(corps === undefined ? {} : { body: JSON.stringify(corps) }) });
const confirme = '?confirm=1';

const estPdf = (nom: string, url: string) => /\.pdf(\?|$)/i.test(url) || /\.pdf$/i.test(nom) || url.includes('application/pdf');

export const metresApi = {
  lots: (p: string) => apiFetch<LotAffaire[]>(`/api/projects/${encodeURIComponent(p)}/lots`),
  charger: (p: string) => apiFetch<DonneesMetres>(racine(p)),
  creerPage: (p: string, corps: { source_type: 'plan' | 'document'; source_id: string; page_number: number; nom: string; largeur: number; hauteur: number }) =>
    apiFetch<PageMetre>(`${racine(p)}/pages`, envoi('POST', corps)),
  calerPage: (p: string, id: string, calage: Calage, base: string) =>
    apiFetch<PageMetre>(`${racine(p)}/pages/${id}`, envoi('PUT', { calage, base_updated_at: base })),
  supprimerPage: (p: string, id: string) => apiFetch(`${racine(p)}/pages/${id}${confirme}`, envoi('DELETE')),
  creerPoste: (p: string, corps: EntreePoste) => apiFetch<{ id: string }>(`${racine(p)}/postes`, envoi('POST', corps)),
  majPoste: (p: string, id: string, corps: EntreePoste, base: string) =>
    apiFetch(`${racine(p)}/postes/${id}`, envoi('PUT', { ...corps, base_updated_at: base })),
  supprimerPoste: (p: string, id: string) => apiFetch(`${racine(p)}/postes/${id}${confirme}`, envoi('DELETE')),
  creerForme: (p: string, corps: EntreeForme) => apiFetch<FormeMesuree>(`${racine(p)}/formes`, envoi('POST', corps)),
  majForme: (p: string, id: string, points: Point[], base: string) =>
    apiFetch(`${racine(p)}/formes/${id}`, envoi('PUT', { points, base_updated_at: base })),
  supprimerForme: (p: string, id: string) => apiFetch(`${racine(p)}/formes/${id}`, envoi('DELETE')),
  creerAnnotation: (p: string, corps: EntreeAnnotation) => apiFetch<Annotation>(`${racine(p)}/annotations`, envoi('POST', corps)),
  majAnnotation: (p: string, id: string, corps: { points?: Point[]; texte?: string | null; couleur?: string }, base: string) =>
    apiFetch(`${racine(p)}/annotations/${id}`, envoi('PUT', { ...corps, base_updated_at: base })),
  supprimerAnnotation: (p: string, id: string) => apiFetch(`${racine(p)}/annotations/${id}`, envoi('DELETE')),
  /** Les PDF de l'affaire : plans puis documents. Une lecture en échec remonte, jamais une liste vide. */
  async sources(p: string): Promise<SourcePdf[]> {
    const q = `?project_id=${encodeURIComponent(p)}`;
    const [plans, documents] = await Promise.all([apiFetch<any[]>(`/api/plans${q}`), apiFetch<any[]>(`/api/documents${q}`)]);
    const lire = (type: SourcePdf['type'], lignes: any[]) => lignes
      .filter(l => l.file_url && estPdf(l.name ?? '', l.file_url))
      .map(l => ({ type, id: String(l.id), nom: l.name || 'PDF', fileUrl: l.file_url as string }));
    return [...lire('plan', plans ?? []), ...lire('document', documents ?? [])];
  },
};
