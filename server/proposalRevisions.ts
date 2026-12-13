// Copie complète d'une proposition ou de son étude de faisabilité AVANT un changement d'indice.
//
// Même principe que server/blockSnapshots.ts (copie avant écriture) :
//   1. quand l'indice change (A vers B), l'état qui QUITTE l'indice est copié dans `proposal_revisions`, avec un résumé
//      de ce qui a changé par rapport à l'indice précédent (src/lib/proposalRevisions.ts) ;
//   2. si la copie ne peut pas être prise (erreur base), le changement est refusé (500 `SNAPSHOT_FAILED`) et rien n'est
//      écrit : mieux vaut ne rien changer que perdre l'ancien indice ;
//   3. une table absente (instance non migrée) ne bloque pas : c'est journalisé, le changement d'indice reste possible.
// Aucune purge : tous les indices sont conservés.
import type { Response } from 'express';
import { tenantScopedFrom } from './tenantScopedFrom';
import {
  sameIndice, summarizeFeasibility, summarizeProposition,
  type RevisionChange, type RevisionKind,
} from '../src/lib/proposalRevisions';

const TABLE = 'proposal_revisions';

export type RevisionReason = 'changement_indice' | 'restauration';

/** Table absente : instance dont la base n'a pas encore joué migrate_proposal_revisions.sql. */
export function isMissingRevisionTable(error: any): boolean {
  const message = String(error?.message || '');
  return error?.code === '42P01' || error?.code === 'PGRST205'
    || (/proposal_revisions/.test(message) && /does not exist|schema cache/i.test(message));
}

export interface PropositionState { proposal: Record<string, any>; specialties: Record<string, any>[] }
export interface FeasibilityState { meta: { indice: string | null; issueDate: string | null }; sections: Record<string, any>[] }

/** La proposition telle qu'elle est en base (sans le cabinet) et ses spécialités, lues pour être copiées. */
export async function loadPropositionState(
  supabaseAdmin: any, tenantId: string, proposalId: string, row?: Record<string, any> | null,
): Promise<PropositionState | null> {
  let proposal = row ?? null;
  if (!proposal) {
    const { data, error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'proposals').select('*').eq('id', proposalId).maybeSingle();
    if (error) throw error;
    proposal = data;
  }
  if (!proposal) return null;
  const { data: specialties, error: specErr } = await tenantScopedFrom(supabaseAdmin, tenantId, 'proposal_specialties')
    .select('*').eq('proposal_id', proposalId);
  if (specErr) throw specErr;
  const { tenant_id: _tenant, proposal_specialties: _joined, contacts: _contacts, ...clean } = proposal;
  return { proposal: clean, specialties: (specialties ?? []).map(({ tenant_id: _t, ...s }: any) => s) };
}

/** Indice, date de diffusion et rubriques de l'étude de faisabilité, lus pour être copiés. */
export async function loadFeasibilityState(
  supabaseAdmin: any, tenantId: string, proposalId: string, row?: Record<string, any> | null,
): Promise<FeasibilityState | null> {
  let proposal = row ?? null;
  if (!proposal) {
    const { data, error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'proposals')
      .select('id, feasibility_indice, feasibility_issue_date').eq('id', proposalId).maybeSingle();
    if (error) throw error;
    proposal = data;
  }
  if (!proposal) return null;
  const { data: sections, error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'proposal_feasibility_sections')
    .select('*').eq('proposal_id', proposalId).order('sort_order', { ascending: true });
  if (error) throw error;
  return {
    meta: { indice: proposal.feasibility_indice ?? null, issueDate: proposal.feasibility_issue_date ?? null },
    sections: (sections ?? []).map(({ tenant_id: _t, ...s }: any) => s),
  };
}

export interface RevisionInput {
  tenantId: string;
  proposalId: string;
  kind: RevisionKind;
  /** L'indice qui est quitté (vide vaut « A », la valeur par défaut des exports). */
  indice: string | null | undefined;
  issuedAt?: string | null;
  snapshot: PropositionState | FeasibilityState;
  reason?: RevisionReason;
  userId?: string | null;
}

export type RevisionResult = { ok: true; taken: boolean } | { ok: false; error: string };

let lastStamp = 0;
/** Horodatage ISO strictement croissant dans le processus : deux copies prises dans la même milliseconde restent ordonnées. */
function monotonicNow(): string {
  lastStamp = Math.max(Date.now(), lastStamp + 1);
  return new Date(lastStamp).toISOString();
}

function summaryFor(kind: RevisionKind, previous: any, snapshot: PropositionState | FeasibilityState): RevisionChange[] {
  if (kind === 'proposition') {
    return summarizeProposition(previous?.proposal ?? null, (snapshot as PropositionState).proposal);
  }
  return summarizeFeasibility(previous ?? null, snapshot as FeasibilityState);
}

/** Prend la copie complète de l'indice quitté. Le résumé compare avec la copie précédente de la même nature. */
export async function takeRevision(supabaseAdmin: any, input: RevisionInput): Promise<RevisionResult> {
  const { tenantId, proposalId, kind, snapshot } = input;
  const { data: previous, error: previousErr } = await tenantScopedFrom(supabaseAdmin, tenantId, TABLE).select('snapshot')
    .eq('proposal_id', proposalId).eq('kind', kind).order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (previousErr) return failure(previousErr);
  const { error } = await tenantScopedFrom(supabaseAdmin, tenantId, TABLE).insert({
    id: globalThis.crypto.randomUUID(), proposal_id: proposalId, kind,
    indice: (input.indice ?? '').trim().toUpperCase() || 'A',
    issued_at: input.issuedAt ?? null,
    snapshot,
    summary: summaryFor(kind, (previous as any)?.snapshot, snapshot),
    reason: input.reason ?? 'changement_indice',
    created_by: input.userId ?? null,
    created_at: monotonicNow(),
  });
  return error ? failure(error) : { ok: true, taken: true };
}

function failure(error: any): RevisionResult {
  if (isMissingRevisionTable(error)) {
    console.warn('[proposal_revisions] table absente : copie non prise (migrate_proposal_revisions.sql à jouer).');
    return { ok: true, taken: false };
  }
  console.error('[proposal_revisions] copie impossible', error);
  return { ok: false, error: String(error?.message || error) };
}

export interface IndiceChangeGuard {
  res: Response;
  supabaseAdmin: any;
  tenantId: string;
  proposalId: string;
  kind: RevisionKind;
  oldIndice: string | null | undefined;
  newIndice: string | null | undefined;
  /** La ligne `proposals` déjà lue par la route, pour ne pas la relire. */
  row?: Record<string, any> | null;
  issuedAt?: string | null;
  userId?: string | null;
}

/**
 * Garde d'un changement d'indice : prend la copie complète AVANT l'écriture. Rend `true` quand la route doit s'arrêter
 * (copie impossible : réponse 500 `SNAPSHOT_FAILED` déjà envoyée), `false` quand elle peut écrire (indice inchangé
 * ou copie prise).
 */
export async function snapshotBeforeIndiceChange(p: IndiceChangeGuard): Promise<boolean> {
  if (sameIndice(p.oldIndice, p.newIndice)) return false;
  const snapshot = p.kind === 'proposition'
    ? await loadPropositionState(p.supabaseAdmin, p.tenantId, p.proposalId, p.row)
    : await loadFeasibilityState(p.supabaseAdmin, p.tenantId, p.proposalId, p.row);
  if (!snapshot) return false;
  const result = await takeRevision(p.supabaseAdmin, {
    tenantId: p.tenantId, proposalId: p.proposalId, kind: p.kind, indice: p.oldIndice,
    issuedAt: p.issuedAt, snapshot, userId: p.userId,
  });
  if (result.ok) return false;
  p.res.status(500).json({
    error: `Changement d'indice refusé : la copie de l'indice ${(p.oldIndice ?? '').trim() || 'A'} n'a pas pu être prise. Rien n'a été écrit. Réessayez.`,
    code: 'SNAPSHOT_FAILED',
  });
  return true;
}
