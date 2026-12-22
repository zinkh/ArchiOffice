// ── Opérations d'arbre partagées par les ateliers PRO ────────────────────────
// Logique pure, sans React et sans JSX, extraite verbatim de DPGFWorkspace.tsx
// pour être réutilisée par l'atelier BPU/DQE sans dupliquer 800 lignes ni
// toucher à l'éditeur DPGF en production.
//
// Tout est générique sur la FORME des nœuds plutôt que sur les types du DPGF,
// pour que les types du BPU — qui étendent ceux du DPGF — passent tels quels.

import { estTypeChiffrable } from '../../lib/ligneChiffrable';
import type { NatureArticle, NatureHorsBase } from '../../types/dpgf';

// ── Identifiants ─────────────────────────────────────────────────────────────
let _uid = 0;
/**
 * Conservé pour le DPGF, dont les identifiants existants ont cette forme.
 * À NE PAS utiliser pour des nœuds neufs de BPU : le compteur repart de zéro à
 * chaque rechargement, donc deux articles créés dans la même milliseconde de
 * part et d'autre d'un rechargement peuvent entrer en collision — et les prix
 * des offres étant indexés sur ces identifiants, une collision fusionnerait
 * silencieusement les prix de deux articles. Utiliser crypto.randomUUID().
 */
export const uid = () => `id_${Date.now()}_${_uid++}`;

// ── Formules ─────────────────────────────────────────────────────────────────
/**
 * Évalue une cellule commençant par « = ». Le jeu de caractères est filtré
 * avant évaluation, donc l'entrée est bornée à de l'arithmétique.
 *
 * RÉSERVÉ AUX CELLULES SAISIES PAR L'UTILISATEUR. Ne jamais l'appliquer à une
 * donnée importée : au-delà de l'odeur d'injection, la fonction renvoie 0 en
 * cas d'échec, ce qui transformerait « l'entreprise n'a pas chiffré ce poste »
 * en « l'entreprise a chiffré 0 € » — autre chose au moment de classer les
 * offres. Pour les fichiers reçus, voir parseFrenchNumber dans lib/bpuImport.
 */
export function evalFormula(raw: string): number {
  // Virgule décimale française (« 17,7 »), espaces et espaces insécables
  // (séparateur de milliers d'un nombre copié) ne comptent pas.
  const texte = raw.trim().replace(/[\s\u00a0\u202f]/g, '').replace(/,/g, '.');
  // Un reste de calcul flottant (17,7 + 7,35 = 25.049999999999997) n'est pas
  // une valeur saisie : 10 décimales suffisent à l'effacer sans rien arrondir
  // de ce que l'architecte écrit.
  const propre = (n: number) => Number(n.toFixed(10));
  if (!texte.startsWith('=')) {
    const n = parseFloat(texte);
    return Number.isFinite(n) ? propre(n) : 0;
  }
  try {
    const expr = texte.slice(1).replace(/[^0-9+\-*/.()]/g, '');
    // eslint-disable-next-line no-new-func
    const result = Function('"use strict"; return (' + expr + ')')();
    return typeof result === 'number' && isFinite(result) ? propre(result) : 0;
  } catch {
    return 0;
  }
}

// Sept niveaux : 0=lot, 1=chapitre, 2=article, 3 à 6=sous-articles.
export const MAX_ARTICLE_DEPTH = 6;

// ── Formes minimales attendues ───────────────────────────────────────────────
export interface LigneLike {
  id: string;
  prixTotal: number;
  children?: this[] | any[];
  cctpOnly?: boolean;
}
export interface ChapitreLike {
  id: string;
  lignes: any[];
  cctpOnly?: boolean;
}
export interface LotLike {
  id: string;
  chapitres: any[];
  sousTotal: number;
}

// ── Parcours récursifs ───────────────────────────────────────────────────────

export function mutateLigneAtPath<T extends { children?: any[] }>(
  lignes: T[], path: number[], fn: (l: T) => T,
): T[] {
  const [idx, ...rest] = path;
  const newLignes = [...lignes];
  if (rest.length === 0) {
    newLignes[idx] = fn({ ...newLignes[idx] });
  } else {
    const parent = { ...newLignes[idx] };
    parent.children = mutateLigneAtPath(parent.children || [], rest, fn as any);
    newLignes[idx] = parent;
  }
  return newLignes;
}

export function deleteLigneAtPath<T extends { children?: any[] }>(lignes: T[], path: number[]): T[] {
  const [idx, ...rest] = path;
  if (rest.length === 0) {
    return lignes.filter((_, i) => i !== idx);
  }
  const newLignes = [...lignes];
  const parent = { ...newLignes[idx] };
  parent.children = deleteLigneAtPath(parent.children || [], rest);
  newLignes[idx] = parent;
  return newLignes;
}

export function addChildToLigneAtPath<T extends { children?: any[] }>(
  lignes: T[], path: number[], newChild: T,
): T[] {
  const [idx, ...rest] = path;
  const newLignes = [...lignes];
  if (rest.length === 0) {
    const parent = { ...newLignes[idx] };
    parent.children = [...(parent.children || []), newChild];
    newLignes[idx] = parent;
  } else {
    const parent = { ...newLignes[idx] };
    parent.children = addChildToLigneAtPath(parent.children || [], rest, newChild);
    newLignes[idx] = parent;
  }
  return newLignes;
}

/** Retire une ligne et renvoie l'arbre restant ainsi que la ligne retirée. */
export function takeLigneAtPath<T extends { children?: any[] }>(
  lignes: T[], path: number[],
): { lignes: T[]; ligne?: T } {
  if (!path.length) return { lignes };
  const [idx, ...rest] = path;
  if (rest.length === 0) {
    const ligne = lignes[idx];
    return { lignes: lignes.filter((_, i) => i !== idx), ligne };
  }
  const parent = lignes[idx];
  if (!parent) return { lignes };
  const taken = takeLigneAtPath(parent.children || [], rest);
  const next = [...lignes];
  next[idx] = { ...parent, children: taken.lignes };
  return { lignes: next, ligne: taken.ligne };
}

/** Insère une ligne comme soeur à l'index indiqué dans son parent. */
export function insertLigneAtPath<T extends { children?: any[] }>(
  lignes: T[], parentPath: number[], index: number, ligne: T,
): T[] {
  if (!parentPath.length) {
    const next = [...lignes];
    next.splice(Math.max(0, Math.min(index, next.length)), 0, ligne);
    return next;
  }
  const [idx, ...rest] = parentPath;
  const parent = lignes[idx];
  if (!parent) return lignes;
  const next = [...lignes];
  next[idx] = { ...parent, children: insertLigneAtPath(parent.children || [], rest, index, ligne) };
  return next;
}

/** Numérotation alphabétique sans limite à 26 éléments. */
export function alphabeticIndex(index: number): string {
  let result = ''; let n = index + 1;
  while (n > 0) { n--; result = String.fromCharCode(97 + n % 26) + result; n = Math.floor(n / 26); }
  return result;
}
export function childNumber(prefix: string, index: number, depth: number): string {
  return prefix + '.' + (depth === MAX_ARTICLE_DEPTH ? alphabeticIndex(index) : index + 1);
}

/** Renumérote récursivement les articles d'un chapitre après un déplacement. */
export function renumeroterLignes<T extends { numero?: string; children?: any[] }>(
  lignes: T[], prefix: string, depth = 2,
): T[] {
  return lignes.map((ligne, i) => {
    const numero = childNumber(prefix, i, depth);
    return {
      ...ligne,
      numero,
      children: ligne.children?.length ? renumeroterLignes(ligne.children as T[], numero, depth + 1) : ligne.children,
    };
  });
}

/** Déplace une ligne parmi ses frères et renvoie le nouvel arbre. */
export function moveLigneSibling<T extends { children?: any[] }>(lignes: T[], path: number[], direction: -1 | 1): T[] {
  if (!path.length) return lignes;
  const parentPath = path.slice(0, -1);
  const index = path[path.length - 1];
  if (parentPath.length) {
    const parent = lignes[parentPath[0]];
    if (!parent) return lignes;
    const next = [...lignes];
    next[parentPath[0]] = { ...parent, children: moveLigneSibling(parent.children || [], path.slice(1), direction) };
    return next;
  }
  const target = index + direction;
  if (index < 0 || index >= lignes.length || target < 0 || target >= lignes.length) return lignes;
  const next = [...lignes];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

/**
 * Saisie d'un prix : « PM » (ou « P.M. », « pour mémoire ») vaut pour mémoire,
 * tout autre texte est un nombre ou une formule.
 */
export function parsePrixSaisi(raw: string): { pourMemoire: true } | { pourMemoire: false; valeur: number } {
  const t = raw.trim().replace(/[.\s]/g, '').toLowerCase();
  if (t === 'pm' || t === 'pourmémoire' || t === 'pourmemoire') return { pourMemoire: true };
  return { pourMemoire: false, valeur: evalFormula(raw) };
}

type LigneChiffree = { prixTotal: number; type?: string; pourMemoire?: boolean; nature?: NatureArticle; children?: any[] };

/** Option, PSE ou variante : hors du total de base. */
export const estHorsBase = (nature?: NatureArticle): nature is NatureHorsBase => !!nature && nature !== 'base';

/**
 * Montant de BASE d'un article : un parent porte la somme de ses enfants. Un
 * article pour mémoire, une option ou une variante (et tout ce qu'ils
 * contiennent) ne compte pas.
 */
export function sumLigne<T extends LigneChiffree>(ligne: T): number {
  if (ligne.pourMemoire || estHorsBase(ligne.nature)) return 0;
  if (ligne.children && ligne.children.length > 0) {
    return ligne.children.reduce((s: number, c: T) => s + sumLigne(c), 0);
  }
  // Un titre, un commentaire ou un sous-total sans sous-article ne porte pas de prix (ligneChiffrable.ts).
  return estTypeChiffrable(ligne) ? ligne.prixTotal : 0;
}

/**
 * Montant d'une nature donnée (PSE, options ou variantes). La nature d'un
 * parent s'applique à tous ses sous-articles ; un article pour mémoire ne
 * compte pas.
 */
export function sumLigneNature<T extends LigneChiffree>(ligne: T, nature: NatureHorsBase, actif = false): number {
  if (ligne.pourMemoire) return 0;
  if (estHorsBase(ligne.nature) && ligne.nature !== nature) return 0;
  const dedans = actif || ligne.nature === nature;
  if (ligne.children && ligne.children.length > 0) {
    return ligne.children.reduce((s: number, c: T) => s + sumLigneNature(c, nature, dedans), 0);
  }
  return dedans && estTypeChiffrable(ligne) ? ligne.prixTotal : 0;
}

/** Total des PSE, des options ou des variantes d'un lot. */
export function sousTotalNature(lot: { chapitres: any[] }, nature: NatureHorsBase): number {
  return lot.chapitres.reduce(
    (s: number, c: any) => s + (c.cctpOnly ? 0 : c.lignes.reduce((ls: number, l: any) => ls + sumLigneNature(l, nature), 0)), 0,
  );
}

export function collectLigneIdsWithChildren<T extends { id: string; children?: any[] }>(
  lignes: T[], set: Set<string>,
): void {
  lignes.forEach(l => {
    if (l.children && l.children.length > 0) {
      set.add(l.id);
      collectLigneIdsWithChildren(l.children, set);
    }
  });
}

/** Recalcule le sous-total d'un lot en descendant dans les sous-articles. */
export function recomputeLot<L extends LotLike>(lot: L): L {
  const sousTotal = lot.chapitres.reduce(
    (s: number, c: any) => s + c.lignes.reduce((ls: number, l: any) => ls + sumLigne(l), 0), 0,
  );
  return { ...lot, sousTotal };
}

/**
 * Retire un batimentId/phaseId devenu orphelin de tout l'arbre. Appelé quand
 * un bâtiment ou une phase est supprimé du registre du document : sans ça,
 * les lots/chapitres/articles qui pointaient dessus gardaient un identifiant
 * mort, affiché « sans affectation » sans que rien ne dise qu'une suppression
 * en était la cause.
 */
export function purgerDecoupage<L extends LotLike>(
  lots: L[], champ: 'batimentId' | 'phaseId', id: string,
): L[] {
  const purgerNoeud = (noeud: any) => (noeud[champ] === id ? { ...noeud, [champ]: undefined } : noeud);
  const purgerLigne = (ligne: any): any => {
    const next = purgerNoeud(ligne);
    return next.children?.length ? { ...next, children: next.children.map(purgerLigne) } : next;
  };
  return lots.map(lot => ({
    ...purgerNoeud(lot),
    chapitres: lot.chapitres.map((chap: any) => ({
      ...purgerNoeud(chap),
      lignes: chap.lignes.map(purgerLigne),
    })),
  })) as L[];
}

/** Parcourt tous les articles d'un arbre de lots, sous-articles compris. */
export function forEachLigne<L extends LotLike>(
  lots: L[],
  fn: (ligne: any, chapitre: any, lot: L, path: number[]) => void,
): void {
  lots.forEach(lot => {
    lot.chapitres.forEach((chap: any) => {
      const walk = (lignes: any[], prefix: number[]) => {
        lignes.forEach((ligne, i) => {
          const path = [...prefix, i];
          fn(ligne, chap, lot, path);
          if (ligne.children?.length) walk(ligne.children, path);
        });
      };
      walk(chap.lignes, []);
    });
  });
}

// ── Aplatissement pour le rendu de la table ──────────────────────────────────

export interface FlatRow<L = any, C = any, G = any> {
  kind: 'lot' | 'chapitre' | 'ligne';
  lotIdx: number;
  chapIdx?: number;
  lignePath?: number[];
  lot: L;
  chapitre?: C;
  ligne?: G;
  depth: number;
}

export interface ExpansionState {
  expandedLots: Set<string>;
  expandedChaps: Set<string>;
  expandedLignes: Set<string>;
}

/**
 * Construit les lignes visibles de la table. Les nœuds marqués `cctpOnly` sont
 * écartés : ils n'existent que dans la vue CCTP. Les types du BPU ne posent
 * jamais ce drapeau, le filtre est donc sans effet de ce côté.
 */
export function buildFlatRows<L extends LotLike, C extends ChapitreLike, G extends LigneLike>(
  lots: L[], { expandedLots, expandedChaps, expandedLignes }: ExpansionState,
): FlatRow<L, C, G>[] {
  const rows: FlatRow<L, C, G>[] = [];
  lots.forEach((lot, li) => {
    rows.push({ kind: 'lot', depth: 0, lotIdx: li, lot });
    if (!expandedLots.has(lot.id)) return;
    lot.chapitres.forEach((chap: C, ci: number) => {
      if (chap.cctpOnly) return;
      rows.push({ kind: 'chapitre', depth: 1, lotIdx: li, chapIdx: ci, lot, chapitre: chap });
      if (!expandedChaps.has(chap.id)) return;
      const pushLignes = (lignes: G[], pathPrefix: number[], depth: number) => {
        lignes.forEach((ligne, lgi) => {
          if (ligne.cctpOnly) return;
          const lignePath = [...pathPrefix, lgi];
          rows.push({ kind: 'ligne', depth, lotIdx: li, chapIdx: ci, lignePath, lot, chapitre: chap, ligne });
          if (ligne.children && ligne.children.length > 0 && expandedLignes.has(ligne.id) && depth < MAX_ARTICLE_DEPTH) {
            pushLignes(ligne.children as G[], lignePath, depth + 1);
          }
        });
      };
      pushLignes(chap.lignes as G[], [], 2);
    });
  });
  return rows;
}

// ── Clés de ligne ────────────────────────────────────────────────────────────
// Positionnelles, et relues telles quelles. Format conservé à l'identique pour
// que le comportement du DPGF ne bouge pas d'un octet, mais la lecture est
// désormais centralisée ici plutôt que réécrite à la main dans commitEdit.

export function rowKey(r: FlatRow): string {
  return r.kind === 'lot' ? `lot-${r.lotIdx}`
    : r.kind === 'chapitre' ? `chap-${r.lotIdx}-${r.chapIdx}`
    : `ligne-${r.lotIdx}-${r.chapIdx}-${r.lignePath!.join('-')}`;
}

export type ParsedRowKey =
  | { kind: 'lot'; lotIdx: number }
  | { kind: 'chapitre'; lotIdx: number; chapIdx: number }
  | { kind: 'ligne'; lotIdx: number; chapIdx: number; lignePath: number[] }
  | null;

export function parseRowKey(key: string): ParsedRowKey {
  const parts = key.split('-');
  if (parts[0] === 'lot' && parts.length === 2) {
    return { kind: 'lot', lotIdx: Number(parts[1]) };
  }
  if (parts[0] === 'chap' && parts.length === 3) {
    return { kind: 'chapitre', lotIdx: Number(parts[1]), chapIdx: Number(parts[2]) };
  }
  if (parts[0] === 'ligne' && parts.length >= 4) {
    return { kind: 'ligne', lotIdx: Number(parts[1]), chapIdx: Number(parts[2]), lignePath: parts.slice(3).map(Number) };
  }
  return null;
}

// ── Collecte des IDs d'articles ──────────────────────────────────────────────
// Factorisé depuis ProTab.editDpgf / editBpu où la même traversée était
// dupliquée mot pour mot en deux lambdas « any » inline.

/** Collecte récursivement tous les identifiants de lignes dans un arbre DPGF/BPU. */
export function collectLigneIds(doc: { lots?: { chapitres?: { lignes?: any[] }[] }[] } | null | undefined, out: Set<string>): void {
  if (!doc?.lots) return;
  const walk = (xs: any[]) => xs?.forEach((x: any) => { if (x.id) out.add(x.id); walk(x.children ?? []); });
  doc.lots.forEach((l: any) => l.chapitres?.forEach((c: any) => walk(c.lignes ?? [])));
}

/**
 * Retourne les lignes de `next` dont l'id n'est pas dans `beforeIds` et qui ont
 * une désignation — ce sont les articles nouvellement ajoutés à envoyer à la
 * bibliothèque de prix du cabinet.
 */
/** Désignations posées par défaut à la création d'une ligne : jamais un ouvrage à garder dans la bibliothèque. */
const DESIGNATIONS_PAR_DEFAUT = new Set(['nouvel article', 'nouvel ouvrage']);

/**
 * Parmi les lignes nouvellement créées, celles qui valent d'entrer d'elles-mêmes dans la bibliothèque d'ouvrages :
 * une vraie désignation (pas celle posée par défaut) ET au moins un prix ou une unité. Une ligne vide, ou chiffrée
 * à zéro sans unité (création manuelle, copier-coller, génération par l'IA), n'est qu'un brouillon : l'y envoyer
 * remplissait la bibliothèque d'articles vides. L'envoi explicite (« Envoyer vers la bibliothèque ») reste possible
 * pour n'importe quelle ligne.
 */
export function lignesPourBibliotheque<T extends { designation?: string; unite?: string; prixUnitaire?: number }>(lignes: T[]): T[] {
  return lignes.filter(l => {
    const designation = (l.designation ?? '').trim().toLowerCase();
    if (!designation || DESIGNATIONS_PAR_DEFAUT.has(designation)) return false;
    return Number(l.prixUnitaire) > 0 || (l.unite ?? '').trim() !== '';
  });
}

export function collectNouvellesLignes(
  next: { lots?: { chapitres?: { lignes?: any[] }[] }[] } | null | undefined,
  beforeIds: Set<string>,
): Array<{ id: string; numero?: string; designation: string; unite?: string; prixUnitaire?: number }> {
  const added: Array<{ id: string; numero?: string; designation: string; unite?: string; prixUnitaire?: number }> = [];
  const walk = (xs: any[]) => xs?.forEach((x: any) => {
    if (x.id && !beforeIds.has(x.id) && x.designation) added.push(x);
    walk(x.children ?? []);
  });
  next?.lots?.forEach((l: any) => l.chapitres?.forEach((c: any) => walk(c.lignes ?? [])));
  return added;
}
