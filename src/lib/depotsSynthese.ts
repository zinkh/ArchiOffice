// « Dépôts des entreprises » : lecture synthétique des remises reçues. Fonctions pures, sans écran ni réseau.
//
// Quatre besoins, tous déduits des remises déjà reçues (aucune donnée nouvelle, aucune migration) :
//  - une LIGNE DE SYNTHÈSE par entreprise (combien à traiter, hors délai, quelle est la prochaine action) ;
//  - le MARQUAGE GROUPÉ des pièces administratives (attestations, Kbis...) qui n'appellent aucune intégration ;
//  - des FILTRES (à traiter, hors délai, un lot, une entreprise) ;
//  - le REPLI des anciennes versions d'un même document, sans jamais cacher une pièce encore à traiter.
import type { DepotKind, DepotStatut } from './consultationDepot';

/** Ce que ces fonctions lisent d'une remise (`DepotRecu` en est un sur-ensemble). */
export interface RemiseLue {
  id: string;
  entreprise_id: string;
  lot_id: string | null;
  kind: DepotKind;
  version: number;
  status: DepotStatut;
  hors_delai: boolean;
  received_at: string;
  scelle: boolean;
  file_name?: string | null;
}

/**
 * Une pièce administrative est un fichier déposé sans rôle dans l'offre (attestation d'assurance, Kbis,
 * attestations fiscales) : un bordereau, un acte d'engagement ou une saisie en ligne se traitent, pas elle.
 */
export const estAdministrative = (d: Pick<RemiseLue, 'kind'>): boolean => d.kind === 'fichier';

/** Une remise sur laquelle un geste est possible : à traiter et pas sous pli scellé. */
export const estATraiter = (d: Pick<RemiseLue, 'status' | 'scelle'>): boolean => d.status === 'recu' && !d.scelle;

/** Nom de fichier comparable : casse, accents, espaces et suffixe de version (« v2 », « (3) », « copie ») ignorés. */
export function nomComparable(nom: string | null | undefined): string {
  return (nom ?? '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\.[a-z0-9]{2,5}$/, '')
    .replace(/[\s_-]*(\(\d+\)|v\d+|copie|final)\s*$/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Ce qui fait que deux remises sont deux VERSIONS du même document : même lot, même nature et, pour une pièce
 * libre, même nom de fichier comparable (une entreprise qui renvoie son bordereau n'a pas renvoyé son Kbis).
 */
export function cleVersion(d: Pick<RemiseLue, 'lot_id' | 'kind' | 'file_name'>): string {
  const base = `${d.lot_id ?? '*'}|${d.kind}`;
  return d.kind === 'fichier' ? `${base}|${nomComparable(d.file_name)}` : base;
}

const plusRecenteD = (a: RemiseLue, b: RemiseLue): number =>
  (b.version - a.version) || b.received_at.localeCompare(a.received_at);

export interface RepliVersions<T extends RemiseLue> {
  /** Remises à montrer, dans l'ordre d'origine. */
  visibles: T[];
  /** Pour une remise visible, ses versions antérieures repliées (plus récente d'abord). */
  anterieures: Map<string, T[]>;
}

/**
 * Garde visible la dernière version de chaque document et replie les précédentes. Une version plus ancienne
 * qui reste À TRAITER n'est JAMAIS repliée : le repli ne doit pas faire disparaître du travail.
 */
export function replierVersions<T extends RemiseLue>(lignes: readonly T[]): RepliVersions<T> {
  const parCle = new Map<string, T[]>();
  for (const d of lignes) {
    const cle = cleVersion(d);
    parCle.set(cle, [...(parCle.get(cle) ?? []), d]);
  }
  const repliees = new Set<string>();
  const anterieures = new Map<string, T[]>();
  for (const groupe of parCle.values()) {
    if (groupe.length < 2) continue;
    const [derniere, ...autres] = [...groupe].sort(plusRecenteD);
    // Seul le traité se replie : un pli scellé encore « reçu » reste à faire, même si on ne peut pas l'ouvrir.
    const aReplier = autres.filter(d => d.status !== 'recu');
    if (!aReplier.length) continue;
    aReplier.forEach(d => repliees.add(d.id));
    anterieures.set(derniere.id, aReplier);
  }
  return { visibles: lignes.filter(d => !repliees.has(d.id)), anterieures };
}

export interface FiltreDepots {
  /** Seulement ce qui reste à traiter. */
  aTraiter: boolean;
  /** Seulement les remises reçues après la date limite. */
  horsDelai: boolean;
  /** Un lot (identifiant), ou `''` pour tous. */
  lotId: string;
  /** Une entreprise (identifiant), ou `''` pour toutes. */
  entrepriseId: string;
}

export const FILTRE_VIDE: FiltreDepots = { aTraiter: false, horsDelai: false, lotId: '', entrepriseId: '' };

export const filtreActif = (f: FiltreDepots): boolean => f.aTraiter || f.horsDelai || !!f.lotId || !!f.entrepriseId;

/** Une remise sans lot (« tous lots ») passe le filtre d'un lot : elle le concerne. */
export function passeFiltre(d: RemiseLue, f: FiltreDepots): boolean {
  if (f.aTraiter && d.status !== 'recu') return false;
  if (f.horsDelai && !d.hors_delai) return false;
  if (f.lotId && d.lot_id && d.lot_id !== f.lotId) return false;
  if (f.entrepriseId && d.entreprise_id !== f.entrepriseId) return false;
  return true;
}

export const filtrerDepots = <T extends RemiseLue>(lignes: readonly T[], f: FiltreDepots): T[] =>
  filtreActif(f) ? lignes.filter(d => passeFiltre(d, f)) : [...lignes];

export type ProchaineAction =
  | { type: 'saisie' }
  | { type: 'bordereau' }
  | { type: 'acte' }
  | { type: 'administratives'; nombre: number }
  | { type: 'scelle' }
  | { type: 'rien' };

export interface SyntheseEntreprise {
  /** Remises encore à traiter, scellées comprises (elles existent, on ne les ouvre pas). */
  aTraiter: number;
  /** Remises à traiter reçues après la date limite. */
  horsDelai: number;
  /** Pièces administratives à traiter et ouvrables : candidates au marquage groupé. */
  administratives: number;
  /** Anciennes versions repliées sous une version plus récente. */
  versionsRepliees: number;
  action: ProchaineAction;
}

/**
 * Le bilan d'une entreprise et son geste suivant, du plus important au plus léger : la saisie en ligne, le
 * bordereau, l'acte d'engagement, puis le tas de pièces administratives à cocher d'un coup.
 */
export function syntheseEntreprise(lignes: readonly RemiseLue[]): SyntheseEntreprise {
  const aTraiter = lignes.filter(d => d.status === 'recu');
  const ouvrables = aTraiter.filter(d => !d.scelle);
  const administratives = ouvrables.filter(estAdministrative).length;
  const { anterieures } = replierVersions(lignes);
  const versionsRepliees = [...anterieures.values()].reduce((n, l) => n + l.length, 0);
  const a = (kind: DepotKind) => ouvrables.some(d => d.kind === kind);

  let action: ProchaineAction = { type: 'rien' };
  if (a('saisie')) action = { type: 'saisie' };
  else if (a('bordereau')) action = { type: 'bordereau' };
  else if (a('acte')) action = { type: 'acte' };
  else if (administratives) action = { type: 'administratives', nombre: administratives };
  else if (aTraiter.length) action = { type: 'scelle' };

  return {
    aTraiter: aTraiter.length,
    horsDelai: aTraiter.filter(d => d.hors_delai).length,
    administratives, versionsRepliees, action,
  };
}

/** Libellé de la prochaine action, pour la ligne de synthèse. */
export function libelleAction(action: ProchaineAction): string {
  switch (action.type) {
    case 'saisie': return 'Intégrer la saisie en ligne';
    case 'bordereau': return 'Importer le bordereau';
    case 'acte': return 'Lire l’acte d’engagement';
    case 'administratives': return `Marquer ${action.nombre} pièce${action.nombre > 1 ? 's' : ''} administrative${action.nombre > 1 ? 's' : ''}`;
    case 'scelle': return 'Pli scellé : à ouvrir après la date limite';
    default: return 'Rien à traiter';
  }
}

/** Les pièces qu'un marquage groupé peut traiter : administratives, à traiter et ouvrables. */
export const pieceMarquable = (d: RemiseLue): boolean => estAdministrative(d) && estATraiter(d);
