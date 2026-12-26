// « Offres reçues hors plateforme » : mêmes aides de lecture que les dépôts du portail (`depotsSynthese.ts`),
// adaptées à des pièces qui n'ont ni nature ni numéro de version. Fonctions pures, sans écran ni réseau.
//
//  - UNE LIGNE DE SYNTHÈSE par entreprise ;
//  - le MARQUAGE GROUPÉ des pièces administratives (classées à la main ou reconnues au nom, jamais au contenu) ;
//  - des FILTRES (à traiter, un lot, une entreprise) ;
//  - le REPLI des anciennes versions d'un même document (même nom comparable, même lots), sans jamais
//    cacher une pièce encore à traiter.
import { nomComparable } from './depotsSynthese';
import type { OffreFichierRecu } from './offresRecues';
import { natureDe } from './piecesOffreClassement';

type PieceLue = Pick<OffreFichierRecu, 'id' | 'entreprise_id' | 'entreprise_nom' | 'lots_ids' | 'nom' | 'chemin' | 'recu_le' | 'statut' | 'nature'>;

/**
 * Une pièce est administrative quand l'architecte l'a classée ainsi, ou à défaut quand son nom le dit sans parler
 * de l'offre elle-même (`classerPiece`) : en cas de doute elle reste à traiter à la main.
 */
export const estPieceAdministrative = (o: Pick<OffreFichierRecu, 'nom' | 'chemin' | 'nature'>): boolean => natureDe(o) === 'administratif';

export const estAFaire = (o: Pick<OffreFichierRecu, 'statut'>): boolean => o.statut === 'recu';

/** Les pièces qu'un marquage groupé peut traiter : à faire et administratives. */
export const pieceMarquableOffre = (o: PieceLue): boolean => estAFaire(o) && estPieceAdministrative(o);

/** Deux pièces sont deux versions d'un même document : mêmes lots, même nom comparable (« v2 », « copie »... ignorés). */
export function cleVersionOffre(o: Pick<OffreFichierRecu, 'lots_ids' | 'nom'>): string {
  return `${[...o.lots_ids].sort().join(',') || '*'}|${nomComparable(o.nom)}`;
}

export interface RepliOffres<T extends PieceLue> {
  visibles: T[];
  /** Pour une pièce visible, ses versions antérieures repliées (plus récente d'abord). */
  anterieures: Map<string, T[]>;
}

/** Garde la dernière version (date de réception) de chaque document et replie les précédentes déjà traitées. */
export function replierVersionsOffres<T extends PieceLue>(lignes: readonly T[]): RepliOffres<T> {
  const parCle = new Map<string, T[]>();
  for (const o of lignes) {
    const cle = cleVersionOffre(o);
    parCle.set(cle, [...(parCle.get(cle) ?? []), o]);
  }
  const repliees = new Set<string>();
  const anterieures = new Map<string, T[]>();
  for (const groupe of parCle.values()) {
    if (groupe.length < 2) continue;
    const [derniere, ...autres] = [...groupe].sort((a, b) => b.recu_le.localeCompare(a.recu_le));
    // Seul le traité se replie : une ancienne version encore à faire reste visible.
    const aReplier = autres.filter(o => !estAFaire(o));
    if (!aReplier.length) continue;
    aReplier.forEach(o => repliees.add(o.id));
    anterieures.set(derniere.id, aReplier);
  }
  return { visibles: lignes.filter(o => !repliees.has(o.id)), anterieures };
}

export interface FiltreOffres {
  aTraiter: boolean;
  /** Un lot (identifiant), ou `''` pour tous. */
  lotId: string;
  /** Une entreprise (identifiant, à défaut son nom), ou `''` pour toutes. */
  entrepriseId: string;
}

export const FILTRE_OFFRES_VIDE: FiltreOffres = { aTraiter: false, lotId: '', entrepriseId: '' };

export const filtreOffresActif = (f: FiltreOffres): boolean => f.aTraiter || !!f.lotId || !!f.entrepriseId;

/** Identifiant de regroupement d'une entreprise : sa fiche, à défaut son nom (une pièce peut n'avoir que le nom). */
export const cleEntrepriseOffre = (o: Pick<OffreFichierRecu, 'entreprise_id' | 'entreprise_nom'>): string => o.entreprise_id || o.entreprise_nom;

/** Une pièce sans lot (« tous lots ») passe le filtre d'un lot : elle le concerne. */
export function passeFiltreOffre(o: PieceLue, f: FiltreOffres): boolean {
  if (f.aTraiter && !estAFaire(o)) return false;
  if (f.lotId && o.lots_ids.length > 0 && !o.lots_ids.includes(f.lotId)) return false;
  if (f.entrepriseId && cleEntrepriseOffre(o) !== f.entrepriseId) return false;
  return true;
}

export const filtrerOffres = <T extends PieceLue>(lignes: readonly T[], f: FiltreOffres): T[] =>
  filtreOffresActif(f) ? lignes.filter(o => passeFiltreOffre(o, f)) : [...lignes];

export type ActionOffres = { type: 'offres'; nombre: number } | { type: 'administratives'; nombre: number } | { type: 'rien' };

export interface SyntheseOffres {
  aTraiter: number;
  administratives: number;
  versionsRepliees: number;
  action: ActionOffres;
}

/** Le bilan d'une entreprise : ce qui est à lire d'abord (l'offre), puis le tas de pièces administratives à cocher d'un coup. */
export function syntheseOffres(lignes: readonly PieceLue[]): SyntheseOffres {
  const aFaire = lignes.filter(estAFaire);
  const administratives = aFaire.filter(estPieceAdministrative).length;
  const offres = aFaire.length - administratives;
  const { anterieures } = replierVersionsOffres(lignes);
  const versionsRepliees = [...anterieures.values()].reduce((n, l) => n + l.length, 0);
  const action: ActionOffres = offres > 0 ? { type: 'offres', nombre: offres }
    : administratives > 0 ? { type: 'administratives', nombre: administratives } : { type: 'rien' };
  return { aTraiter: aFaire.length, administratives, versionsRepliees, action };
}

export function libelleActionOffres(action: ActionOffres): string {
  switch (action.type) {
    case 'offres': return `${action.nombre} document${action.nombre > 1 ? 's' : ''} à lire`;
    case 'administratives': return `Marquer ${action.nombre} pièce${action.nombre > 1 ? 's' : ''} administrative${action.nombre > 1 ? 's' : ''}`;
    default: return 'Rien à traiter';
  }
}
