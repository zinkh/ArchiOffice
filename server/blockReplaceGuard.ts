// Garde-fou des routes qui REMPLACENT un bloc entier (jsonb ou document) : refuser de remplacer un contenu
// non vide par un contenu vide, sauf confirmation explicite du client.
//
// Origine : le 11/12/2026, la consultation ACT de l'affaire SELIA (80 entreprises, 10 offres, 23 documents DCE) a été
// écrasée par l'état vide par défaut d'un écran dont la lecture avait échoué. `PUT /api/projects/:id/act` acceptait
// ce remplacement sans rien contrôler. Ce module est le modèle réutilisé par toutes les routes de ce genre
// (ACT, DPGF, BPU/DQE...) : une seule définition de « vide », un seul code d'erreur, une seule confirmation.
//
// Ce que le garde ne fait PAS : il ne compare pas les révisions (voir `dpgfs.revision`, `act_data.updated_at`) et ne
// juge pas une réduction partielle (voir `isStrongShrink`, proposé mais non branché).
import { createHash } from 'crypto';
import type { Request, Response } from 'express';

/** Code renvoyé en 409 : le remplacement viderait un contenu existant et n'a pas été confirmé. */
export const EMPTY_REPLACE_CODE = 'EMPTY_REPLACE_REFUSED';

const MAX_DEPTH = 8;

/**
 * Nombre d'éléments portés par un bloc : tous les éléments des tableaux, à tous les niveaux, plus ceux des objets
 * imbriqués. Les valeurs simples (textes, nombres, booléens) ne comptent pas : l'état vide par défaut d'un écran en
 * porte toujours (taux de TVA, libellés), ce n'est pas du contenu qu'on perd. Un bloc « chaîne JSON » est lu d'abord.
 */
export function contentCount(value: unknown, depth = 0): number {
  if (depth > MAX_DEPTH || value === null || value === undefined) return 0;
  if (typeof value === 'string') {
    const t = value.trim();
    if (!(t.startsWith('{') || t.startsWith('['))) return 0;
    try { return contentCount(JSON.parse(t), depth + 1); } catch { return 0; }
  }
  if (Array.isArray(value)) return value.reduce<number>((n, el) => n + 1 + contentCount(el, depth + 1), 0);
  if (typeof value === 'object') return Object.values(value as Record<string, unknown>).reduce<number>((n, v) => n + contentCount(v, depth + 1), 0);
  return 0;
}

/** Le bloc ne porte aucun élément (`{}`, `[]`, `null`, ou un squelette de tableaux vides). */
export const isEmptyBlock = (value: unknown): boolean => contentCount(value) === 0;

/** Le remplacement viderait un bloc qui porte du contenu. */
export function wouldEmptyBlock(existing: unknown, incoming: unknown): boolean {
  return contentCount(existing) > 0 && contentCount(incoming) === 0;
}

/**
 * Réduction forte (moins d'un cinquième du contenu, sur un bloc d'au moins `minimum` éléments). Sert à décider d'un
 * instantané AVANT remplacement : proposé, non branché sans accord (voir le rapport de la correction).
 */
export function isStrongShrink(existing: unknown, incoming: unknown, minimum = 10): boolean {
  const avant = contentCount(existing);
  return avant >= minimum && contentCount(incoming) * 5 < avant;
}

/** Confirmation explicite : `?confirmEmpty=1` (le client la pose quand la personne vient de TOUT retirer). */
export function emptyConfirmed(req: Pick<Request, 'query'>): boolean {
  const v = (req.query as Record<string, unknown> | undefined)?.confirmEmpty;
  return v === '1' || v === 'true';
}

/**
 * Applique le garde : rend `true` et répond 409 quand le remplacement est refusé (l'appelant s'arrête), `false` sinon.
 * `label` nomme le bloc dans le message montré à la personne.
 */
export function refuseEmptyReplace(
  req: Pick<Request, 'query'>, res: Response, existing: unknown, incoming: unknown, label: string,
): boolean {
  if (!wouldEmptyBlock(existing, incoming) || emptyConfirmed(req)) return false;
  res.status(409).json({
    error: `Enregistrement refusé : ${label} enregistré(e) contient des éléments et l'envoi est vide. Rien n'a été écrit. `
      + 'Rechargez la page ; si vous avez bien tout retiré, confirmez le remplacement.',
    code: EMPTY_REPLACE_CODE,
    existing_items: contentCount(existing),
  });
  return true;
}

/**
 * Révision d'un bloc sans colonne de version : l'empreinte de son contenu stocké. Rendue à la lecture (`_rev`) et
 * renvoyée à l'écriture (`?baseRev=`) : si le bloc a changé entre-temps, l'empreinte diffère (409 `DOC_STALE`).
 * Calculée sur la valeur STOCKÉE (jamais sur une valeur enrichie à la lecture) ; le jsonb de Postgres rend ses clés
 * dans un ordre stable, donc deux lectures d'un bloc inchangé donnent la même empreinte.
 */
export const revisionDuBloc = (value: unknown): string =>
  createHash('sha1').update(JSON.stringify(value ?? null)).digest('hex').slice(0, 16);
