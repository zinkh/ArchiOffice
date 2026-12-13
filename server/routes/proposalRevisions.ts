// Historique des indices d'une proposition et de son étude de faisabilité : consultation, motif et restauration.
// Les copies sont prises par server/proposalRevisions.ts quand l'indice change (PUT /api/proposals/:id et
// PUT /api/proposals/:id/feasibility-meta) ; ces routes les relisent. Aucune copie n'est jamais supprimée.
import type { Express } from 'express';
import { tenantScopedFrom } from '../tenantScopedFrom';
import {
  isMissingRevisionTable, loadFeasibilityState, loadPropositionState, takeRevision,
  type FeasibilityState, type PropositionState,
} from '../proposalRevisions';
import { nextIndice, RESTORE_PROTECTED_COLUMNS, type RevisionKind } from '../../src/lib/proposalRevisions';

export interface RouteDeps {
  supabaseAdmin: any;
  getTenantId: (userId: string) => Promise<string>;
}

const TABLE = 'proposal_revisions';
const MAX_NOTE = 500;
const LIST_COLUMNS = 'id, proposal_id, kind, indice, issued_at, summary, reason, note, created_by, created_at';
const KINDS: readonly RevisionKind[] = ['proposition', 'faisabilite'];
const SIGNATURE_IN_PROGRESS = ['creating', 'draft', 'unknown', 'inprogress'];

function isKind(value: unknown): value is RevisionKind {
  return typeof value === 'string' && (KINDS as readonly string[]).includes(value);
}

/** La ligne de proposition à restaurer : tout sauf l'identité, le statut, le suivi et la signature. */
export function restorablePropositionPatch(snapshotProposal: Record<string, any>): Record<string, any> {
  const patch: Record<string, any> = {};
  for (const [column, value] of Object.entries(snapshotProposal)) {
    if (!RESTORE_PROTECTED_COLUMNS.includes(column)) patch[column] = value;
  }
  return patch;
}

export function registerProposalRevisionRoutes(app: Express, { supabaseAdmin, getTenantId }: RouteDeps) {
  const revisions = (tenantId: string) => tenantScopedFrom(supabaseAdmin, tenantId, TABLE);

  app.get('/api/proposals/:id/revisions', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const kind = req.query?.kind;
      if (kind !== undefined && !isKind(kind)) return res.status(400).json({ error: 'Nature d\'historique invalide.' });
      let query = revisions(tenantId).select(LIST_COLUMNS).eq('proposal_id', req.params.id);
      if (kind) query = query.eq('kind', kind);
      const { data, error } = await query.order('created_at', { ascending: false });
      if (error) {
        // Instance non migrée : un historique vide, jamais une erreur qui casserait l'écran.
        if (isMissingRevisionTable(error)) return res.json({ available: false, revisions: [] });
        throw error;
      }
      res.json({ available: true, revisions: data ?? [] });
    } catch (e: any) { console.error(e); res.status(500).json({ error: "Échec de la lecture de l'historique des indices." }); }
  });

  app.get('/api/proposals/:id/revisions/:revisionId', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { data, error } = await revisions(tenantId).select('*')
        .eq('id', req.params.revisionId).eq('proposal_id', req.params.id).maybeSingle();
      if (error) throw error;
      if (!data) return res.status(404).json({ error: 'Indice introuvable.' });
      res.json(data);
    } catch (e: any) { console.error(e); res.status(500).json({ error: "Échec de la lecture de l'indice." }); }
  });

  // Motif libre d'un indice (« demande du MOA du 12/12 ») : seul champ modifiable d'une copie.
  app.put('/api/proposals/:id/revisions/:revisionId', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, MAX_NOTE) : null;
      if (note === null) return res.status(400).json({ error: 'Motif invalide.' });
      const { data: current } = await revisions(tenantId).select('id')
        .eq('id', req.params.revisionId).eq('proposal_id', req.params.id).maybeSingle();
      if (!current) return res.status(404).json({ error: 'Indice introuvable.' });
      const { error } = await revisions(tenantId).update({ note: note || null }).eq('id', req.params.revisionId);
      if (error) throw error;
      res.json({ note: note || null });
    } catch (e: any) { console.error(e); res.status(500).json({ error: "Échec de l'enregistrement du motif." }); }
  });

  app.post('/api/proposals/:id/revisions/:revisionId/restore', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const proposalId = req.params.id;
      const { data: revision, error: readErr } = await revisions(tenantId).select('*')
        .eq('id', req.params.revisionId).eq('proposal_id', proposalId).maybeSingle();
      if (readErr) throw readErr;
      if (!revision) return res.status(404).json({ error: 'Indice introuvable.' });
      const ctx = { tenantId, proposalId, userId: req.user.id as string };
      const outcome = revision.kind === 'proposition'
        ? await restoreProposition(ctx, revision.snapshot as PropositionState)
        : await restoreFeasibility(ctx, revision.snapshot as FeasibilityState);
      res.status(outcome.status).json(outcome.body);
    } catch (e: any) { console.error(e); res.status(500).json({ error: "Échec de la restauration de l'indice." }); }
  });

  interface RestoreContext { tenantId: string; proposalId: string; userId: string }
  interface Outcome { status: number; body: Record<string, unknown> }

  const refused = (status: number, error: string, code?: string): Outcome => ({ status, body: { error, ...(code ? { code } : {}) } });
  const copyFailed = (): Outcome => refused(500,
    "Restauration refusée : la copie de l'état actuel n'a pas pu être prise. Rien n'a été modifié. Réessayez.", 'SNAPSHOT_FAILED');
  const partial = (indice: string): Outcome => refused(500,
    `Restauration interrompue. L'état d'avant est conservé dans l'historique (indice ${indice}) : rétablissez-le depuis l'historique.`, 'RESTORE_PARTIAL');

  async function restoreProposition(ctx: RestoreContext, target: PropositionState): Promise<Outcome> {
    const { tenantId, proposalId } = ctx;
    const current = await loadPropositionState(supabaseAdmin, tenantId, proposalId);
    if (!current) return refused(404, 'Proposition introuvable.');
    if (SIGNATURE_IN_PROGRESS.includes(current.proposal.signature_status)) {
      return refused(409, 'Terminez ou retirez la demande de signature avant de restaurer un indice.');
    }
    if (current.proposal.archived_at) return refused(409, 'Restaurez cette proposition avant de la modifier.');
    const copy = await takeRevision(supabaseAdmin, {
      tenantId, proposalId, kind: 'proposition', indice: current.proposal.ind, snapshot: current,
      reason: 'restauration', userId: ctx.userId,
    });
    if (!copy.ok) return copyFailed();
    const indice = nextIndice(current.proposal.ind);
    const oldIndice = String(current.proposal.ind || 'A');
    const { error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'proposals')
      .update({ ...restorablePropositionPatch(target.proposal ?? {}), ind: indice }).eq('id', proposalId);
    if (error) { console.error(error); return partial(oldIndice); }
    const replaced = await replaceSpecialties(tenantId, proposalId, target.specialties ?? [], current.specialties);
    return replaced ? { status: 200, body: { restored: true, kind: 'proposition', indice } } : partial(oldIndice);
  }

  /** Remplace les spécialités ; si l'insertion échoue, remet celles d'avant. Rend faux en cas d'échec. */
  async function replaceSpecialties(tenantId: string, proposalId: string, next: Record<string, any>[], previous: Record<string, any>[]): Promise<boolean> {
    const table = () => tenantScopedFrom(supabaseAdmin, tenantId, 'proposal_specialties');
    const withProposal = (rows: Record<string, any>[]) => rows.map(r => ({ ...r, proposal_id: proposalId }));
    const { error: delErr } = await table().delete().eq('proposal_id', proposalId);
    if (delErr) { console.error(delErr); return false; }
    if (next.length === 0) return true;
    const { error } = await table().insert(withProposal(next));
    if (!error) return true;
    console.error(error);
    if (previous.length) await table().insert(withProposal(previous));
    return false;
  }

  async function restoreFeasibility(ctx: RestoreContext, target: FeasibilityState): Promise<Outcome> {
    const { tenantId, proposalId } = ctx;
    const current = await loadFeasibilityState(supabaseAdmin, tenantId, proposalId);
    if (!current) return refused(404, 'Proposition introuvable.');
    const copy = await takeRevision(supabaseAdmin, {
      tenantId, proposalId, kind: 'faisabilite', indice: current.meta.indice, issuedAt: current.meta.issueDate,
      snapshot: current, reason: 'restauration', userId: ctx.userId,
    });
    if (!copy.ok) return copyFailed();
    const oldIndice = String(current.meta.indice || 'A');
    const sections = () => tenantScopedFrom(supabaseAdmin, tenantId, 'proposal_feasibility_sections');
    const withProposal = (rows: Record<string, any>[]) => rows.map(r => ({ ...r, proposal_id: proposalId }));
    const { error: delErr } = await sections().delete().eq('proposal_id', proposalId);
    if (delErr) { console.error(delErr); return partial(oldIndice); }
    if ((target.sections ?? []).length > 0) {
      const { error } = await sections().insert(withProposal(target.sections));
      if (error) {
        console.error(error);
        if (current.sections.length) await sections().insert(withProposal(current.sections));
        return partial(oldIndice);
      }
    }
    const indice = nextIndice(current.meta.indice);
    const { error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'proposals')
      .update({ feasibility_indice: indice, feasibility_issue_date: new Date().toISOString().slice(0, 10) }).eq('id', proposalId);
    if (error) { console.error(error); return partial(oldIndice); }
    return { status: 200, body: { restored: true, kind: 'faisabilite', indice } };
  }
}
