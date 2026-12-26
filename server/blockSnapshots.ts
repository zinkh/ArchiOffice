// Instantanés automatiques AVANT le remplacement d'un bloc entier (suite de l'incident SELIA, 11/12/2026).
//
// `protegerRemplacement` est appelé par les routes qui remplacent un bloc en bloc (consultation ACT, DPGF, BPU/DQE,
// planning de chantier), juste après la lecture de la ligne existante et AVANT l'écriture :
//   1. un remplacement qui viderait un bloc non vide sans confirmation est refusé (409, voir blockReplaceGuard) ;
//   2. un remplacement qui réduit FORTEMENT le bloc (moins d'un cinquième, `isStrongShrink`) ou un vidage confirmé
//      (`?confirmEmpty=1`) prend d'abord une copie de la ligne existante dans `block_snapshots` ;
//   3. si cette copie ne peut pas être prise (erreur base), le remplacement est refusé (500) : mieux vaut ne rien
//      écrire que perdre sans filet. Une table absente (instance non migrée) ne bloque pas : c'est journalisé.
// Rétention : les SNAPSHOT_KEEP derniers instantanés par (cabinet, affaire, bloc).
//
// Pas de restauration automatique : `GET /api/projects/:id/snapshots` les liste et rend le contenu, la remise en place
// est une décision de la personne (voir server/routes/blockSnapshots.ts).
import type { Request, Response } from 'express';
import { tenantScopedFrom } from './tenantScopedFrom';
import { contentCount, emptyConfirmed, isStrongShrink, refuseEmptyReplace, wouldEmptyBlock } from './blockReplaceGuard';

export const SNAPSHOT_BLOCKS = ['act_data', 'bpu_data', 'dpgfs', 'project_chantier_planning', 'study_boards'] as const;
export type SnapshotBlock = typeof SNAPSHOT_BLOCKS[number];
export type SnapshotReason = 'remplacement_fort' | 'vidage_confirme' | 'conflit_version_locale' | 'conflit_version_stockee';

/** Nombre d'instantanés gardés par (cabinet, affaire, bloc). */
export const SNAPSHOT_KEEP = 20;

/** Table absente : instance dont la base n'a pas encore joué migrate_block_snapshots.sql. */
export function isMissingSnapshotTable(error: any): boolean {
  const message = String(error?.message || '');
  return error?.code === '42P01' || error?.code === 'PGRST205'
    || (/block_snapshots/.test(message) && /does not exist|schema cache/i.test(message));
}

export interface SnapshotInput {
  tenantId: string;
  projectId: string;
  block: SnapshotBlock;
  reason: SnapshotReason;
  /** La ligne (ou le bloc) à mettre de côté, telle qu'elle a été lue. */
  content: unknown;
  userId?: string | null;
}

export type SnapshotResult = { ok: true; taken: boolean } | { ok: false; error: string };

/** Prend un instantané, puis ne garde que les SNAPSHOT_KEEP plus récents du même (cabinet, affaire, bloc). */
export async function takeSnapshot(supabaseAdmin: any, input: SnapshotInput): Promise<SnapshotResult> {
  const { tenantId, projectId, block, reason, content, userId } = input;
  const { error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'block_snapshots').insert({
    id: globalThis.crypto.randomUUID(), project_id: projectId, block, reason,
    content: content ?? {}, items: contentCount(content), created_by: userId ?? null,
  });
  if (error) {
    if (isMissingSnapshotTable(error)) {
      console.warn('[block_snapshots] table absente : instantané non pris (migrate_block_snapshots.sql à jouer).');
      return { ok: true, taken: false };
    }
    console.error('[block_snapshots] instantané impossible', error);
    return { ok: false, error: String(error.message || error) };
  }
  try {
    const { data: rows } = await tenantScopedFrom(supabaseAdmin, tenantId, 'block_snapshots').select('id')
      .eq('project_id', projectId).eq('block', block).order('created_at', { ascending: false });
    const surplus = ((rows as { id: string }[] | null) ?? []).slice(SNAPSHOT_KEEP).map(r => r.id);
    if (surplus.length) await tenantScopedFrom(supabaseAdmin, tenantId, 'block_snapshots').delete().in('id', surplus);
  } catch (e) {
    // Le nettoyage n'est jamais une raison de perdre l'instantané qui vient d'être pris.
    console.error('[block_snapshots] nettoyage impossible', e);
  }
  return { ok: true, taken: true };
}

export interface ProtegerRemplacement {
  req: Request;
  res: Response;
  supabaseAdmin: any;
  tenantId: string;
  projectId: string;
  block: SnapshotBlock;
  /** Nom du bloc dans le message montré à la personne (« la consultation », « le bordereau »...). */
  label: string;
  /** Les éléments comptés pour juger du vidage ou de la réduction (ex. les `lots` du document). */
  existant: unknown;
  entrant: unknown;
  /** Ce qui est mis de côté : la ligne existante lue avant l'écriture. */
  ligneExistante: unknown;
}

/**
 * Prend la copie de sécurité quand le remplacement réduit fortement le bloc ou vide un bloc dont la personne a confirmé
 * le vidage (`vidageConfirme`). Rend `true` quand la route doit s'arrêter (copie impossible : réponse 500 envoyée).
 */
export async function copieAvantRemplacement(p: ProtegerRemplacement, vidageConfirme: boolean): Promise<boolean> {
  if (!vidageConfirme && !isStrongShrink(p.existant, p.entrant)) return false;
  const r = await takeSnapshot(p.supabaseAdmin, {
    tenantId: p.tenantId, projectId: p.projectId, block: p.block,
    reason: vidageConfirme ? 'vidage_confirme' : 'remplacement_fort',
    content: p.ligneExistante, userId: (p.req as any).user?.id,
  });
  if (r.ok) return false;
  p.res.status(500).json({
    error: `Enregistrement refusé : la copie de sécurité de ${p.label} n'a pas pu être prise. Rien n'a été écrit. Réessayez.`,
    code: 'SNAPSHOT_FAILED',
  });
  return true;
}

/**
 * Garde complète d'un bloc unique : refus du vidage non confirmé, puis copie de sécurité si besoin.
 * Rend `true` quand la route doit s'arrêter (la réponse 409 ou 500 est déjà envoyée), `false` quand elle peut écrire.
 */
export async function protegerRemplacement(p: ProtegerRemplacement): Promise<boolean> {
  if (refuseEmptyReplace(p.req, p.res, p.existant, p.entrant, p.label)) return true;
  return copieAvantRemplacement(p, wouldEmptyBlock(p.existant, p.entrant) && emptyConfirmed(p.req));
}
