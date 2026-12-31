// Métrés sur plan : échelle, géométrie des formes et totaux d'un poste. Fonctions pures, partagées par
// le serveur (contrôle et totaux) et l'atelier de métré.
//
// Les coordonnées sont en unités de page PDF (viewport pdf.js à l'échelle 1, rotation comprise, origine en
// haut à gauche) : elles ne dépendent ni du zoom ni de l'écran. L'échelle d'une page est son nombre de
// mètres par unité, déduit d'un calage (deux points et une cote connue). Aucune échelle n'est devinée :
// sans calage, une surface ou une longueur n'a pas de valeur (et non 0).
import { arrondirQuantite } from './quantites';

export interface Point { x: number; y: number }

/** Deux points d'une page et la distance réelle qui les sépare, en mètres. */
export interface Calage { a: Point; b: Point; distanceM: number }

export type TypePoste = 'surface' | 'lineaire' | 'comptage';
export type NatureForme = 'ajout' | 'deduction';

export interface PosteMetre {
  id: string;
  type: TypePoste;
  /** Poste linéaire seulement : longueur x hauteur donne une surface (murs). */
  hauteur?: number | null;
  /** Multiplicateur (chutes, deux faces...). Absent : 1. */
  coefficient?: number | null;
}

export interface FormeMetre {
  id: string;
  posteId: string;
  pageId: string;
  nature: NatureForme;
  points: Point[];
  /** Hauteur propre à une forme d'un poste linéaire (une ouverture). Absente : celle du poste. */
  hauteur?: number | null;
}

export interface PageEchelle { id: string; metresParUnite: number | null }

export interface MesureForme {
  /** Quantité de la forme, négative pour une déduction, coefficient compris. */
  valeur: number;
  /** Périmètre d'une surface ou longueur d'un tracé, en mètres ; absent pour un comptage. */
  longueur?: number;
  points: number;
}

export interface TotauxPoste {
  total: number;
  unite: string;
  parPage: Record<string, number>;
  /** Pages qui portent des formes mais n'ont pas d'échelle : leur quantité manque au total. */
  pagesSansEchelle: string[];
  negatif: boolean;
}

/** Couleurs proposées pour les postes, distinctes sur un plan noir et blanc (couleurs de DONNÉES). */
export const COULEURS_POSTES = ['#2563eb', '#ea580c', '#16a34a', '#9333ea', '#dc2626', '#0891b2', '#ca8a04', '#db2777', '#4d7c0f', '#475569'];
export const POINTS_MAX = 2000;
export const HAUTEUR_MAX = 1000;
export const COEFFICIENT_MAX = 1000;
/** Marge tolérée hors de la page : un clic au bord ne doit pas être refusé. */
const MARGE_PAGE = 2;

const propre = (n: number) => Number(n.toFixed(10));
const distance = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y);

export function metresParUnite(calage: Calage): number | null {
  const longueur = distance(calage.a, calage.b);
  if (!Number.isFinite(longueur) || longueur < 1) return null;
  if (!Number.isFinite(calage.distanceM) || calage.distanceM <= 0) return null;
  return calage.distanceM / longueur;
}

/** Écart en % entre une seconde cote et ce que donne l'échelle : au-delà de 1 %, le calage est à revoir. */
export function ecartControle(echelle: number, controle: Calage): number {
  return Math.abs(distance(controle.a, controle.b) * echelle - controle.distanceM) / controle.distanceM * 100;
}

/** Aire d'un contour (formule du lacet), en unités de page au carré. */
export function aireBrute(points: readonly Point[]): number {
  let somme = 0;
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    somme += a.x * b.y - b.x * a.y;
  }
  return Math.abs(somme) / 2;
}

export function longueurBrute(points: readonly Point[], ferme: boolean): number {
  let somme = 0;
  for (let i = 1; i < points.length; i += 1) somme += distance(points[i - 1], points[i]);
  if (ferme && points.length > 2) somme += distance(points[points.length - 1], points[0]);
  return somme;
}

const orientation = (a: Point, b: Point, c: Point) => Math.sign((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));

/** Deux côtés non voisins du contour se coupent franchement : la formule du lacet donnerait une aire fausse. */
export function seCroise(points: readonly Point[]): boolean {
  const n = points.length;
  for (let i = 0; i < n; i += 1) {
    const a = points[i];
    const b = points[(i + 1) % n];
    for (let j = i + 2; j < n; j += 1) {
      if (i === 0 && j === n - 1) continue;
      const c = points[j];
      const d = points[(j + 1) % n];
      if (orientation(a, b, c) * orientation(a, b, d) < 0 && orientation(c, d, a) * orientation(c, d, b) < 0) return true;
    }
  }
  return false;
}

export function uniteDuPoste(poste: PosteMetre): string {
  if (poste.type === 'surface') return 'm²';
  if (poste.type === 'comptage') return 'u';
  return poste.hauteur ? 'm²' : 'ml';
}

export function calculerForme(poste: PosteMetre, forme: FormeMetre, echelle: number | null): MesureForme | null {
  const signe = forme.nature === 'deduction' ? -1 : 1;
  const coefficient = poste.coefficient ?? 1;
  const points = forme.points.length;
  if (poste.type === 'comptage') return { valeur: propre(signe * points * coefficient), points };
  if (!echelle) return null;
  if (poste.type === 'surface') {
    return {
      valeur: propre(signe * aireBrute(forme.points) * echelle * echelle * coefficient),
      longueur: propre(longueurBrute(forme.points, true) * echelle),
      points,
    };
  }
  const longueur = propre(longueurBrute(forme.points, false) * echelle);
  const hauteur = poste.hauteur ? (forme.hauteur ?? poste.hauteur) : 1;
  return { valeur: propre(signe * longueur * hauteur * coefficient), longueur, points };
}

export function validerForme(
  poste: PosteMetre, forme: FormeMetre, page: { largeur: number; hauteur: number },
): { ok: true } | { ok: false; raison: string } {
  const refus = (raison: string) => ({ ok: false as const, raison });
  if (forme.nature !== 'ajout' && forme.nature !== 'deduction') return refus('Nature de forme inconnue.');
  const minimum = poste.type === 'surface' ? 3 : poste.type === 'lineaire' ? 2 : 1;
  if (!Array.isArray(forme.points) || forme.points.length < minimum) return refus(`Il faut au moins ${minimum} point(s).`);
  if (forme.points.length > POINTS_MAX) return refus(`Trop de points (${POINTS_MAX} au plus).`);
  const dansLaPage = (p: Point) => Number.isFinite(p?.x) && Number.isFinite(p?.y)
    && p.x >= -MARGE_PAGE && p.y >= -MARGE_PAGE && p.x <= page.largeur + MARGE_PAGE && p.y <= page.hauteur + MARGE_PAGE;
  if (!forme.points.every(dansLaPage)) return refus('Un point est hors de la page.');
  if (poste.type === 'comptage' && forme.nature === 'deduction') return refus('Un comptage n’a pas de déduction : retirez le point.');
  if (poste.type === 'surface' && (seCroise(forme.points) || aireBrute(forme.points) === 0)) {
    return refus('Le contour se croise ou n’a pas de surface.');
  }
  if (forme.hauteur != null && !(Number.isFinite(forme.hauteur) && forme.hauteur > 0 && forme.hauteur <= HAUTEUR_MAX)) {
    return refus('Hauteur invalide.');
  }
  return { ok: true };
}

/**
 * Total d'un poste : chaque page est arrondie à 2 décimales et le total est la somme des pages arrondies,
 * comme le métré d'un article (une ligne par page), pour que ce qui est affiché soit ce qui est additionné.
 */
export function totauxPoste(poste: PosteMetre, formes: readonly FormeMetre[], pages: readonly PageEchelle[]): TotauxPoste {
  const echelles = new Map(pages.map(p => [p.id, p.metresParUnite]));
  const brut = new Map<string, number>();
  const sansEchelle = new Set<string>();
  for (const forme of formes) {
    if (forme.posteId !== poste.id) continue;
    const mesure = calculerForme(poste, forme, echelles.get(forme.pageId) ?? null);
    if (!mesure) { sansEchelle.add(forme.pageId); continue; }
    brut.set(forme.pageId, (brut.get(forme.pageId) ?? 0) + mesure.valeur);
  }
  const parPage = Object.fromEntries([...brut].map(([id, v]) => [id, arrondirQuantite(v)]));
  const total = propre(Object.values(parPage).reduce((s, v) => s + v, 0));
  return { total, unite: uniteDuPoste(poste), parPage, pagesSansEchelle: [...sansEchelle], negatif: total < 0 };
}
