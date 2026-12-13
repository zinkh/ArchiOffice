// Modifications faites par les agents dans le CCTP et le DPGF : liste des modifications à
// confirmer, validation (simple accusé) et annulation (retour à l'état d'avant).
// Toutes les lectures et écritures sont limitées au cabinet ET à la personne dont le jeton
// a servi à l'écriture de l'agent.
import type { Express } from 'express';
import { hashDocument, MAX_PENDING_CHANGES, PENDING_MAX_AGE_DAYS } from '../agentChanges';
import { brut, loadRow, sousVerrou } from './dpgf';

export interface AgentChangeRouteDeps {
  supabaseAdmin: any;
  getTenantId: (userId: string) => Promise<string>;
}

export function registerAgentChangeRoutes(app: Express, { supabaseAdmin: db, getTenantId }: AgentChangeRouteDeps) {
  async function owned(req: any) {
    const tenantId = await getTenantId(req.user.id);
    const { data, error } = await db.from('agent_changes').select('*')
      .eq('tenant_id', tenantId).eq('user_id', req.user.id).eq('id', req.params.id).maybeSingle();
    if (error) throw error;
    return { tenantId, change: data };
  }

  app.get('/api/agent-changes/pending', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const since = new Date(Date.now() - PENDING_MAX_AGE_DAYS * 86_400_000).toISOString();
      const { data, error } = await db.from('agent_changes')
        .select('id,project_id,resource,action,summary,before_data,created_at')
        .eq('tenant_id', tenantId).eq('user_id', req.user.id).eq('status', 'pending')
        .gte('created_at', since).order('created_at', { ascending: false }).limit(MAX_PENDING_CHANGES + 1);
      if (error) throw error;
      const rows: any[] = data ?? [];
      const truncated = rows.length > MAX_PENDING_CHANGES;
      const page = rows.slice(0, MAX_PENDING_CHANGES);
      const ids = [...new Set(page.map(r => r.project_id))];
      const names = new Map<string, string>();
      if (ids.length) {
        const { data: projects } = await db.from('projects').select('id,name').eq('tenant_id', tenantId).in('id', ids);
        for (const p of projects ?? []) names.set(p.id, p.name);
      }
      res.json({
        change_count: page.length,
        truncated,
        items: page.map(r => ({
          id: r.id, project_id: r.project_id, project_name: names.get(r.project_id) ?? '',
          resource: r.resource, action: r.action, summary: r.summary, created_at: r.created_at,
          // Sans état « avant » conservé (document trop volumineux), on peut valider mais pas annuler.
          revertible: typeof r.before_data === 'string' && r.before_data.length > 0,
        })),
      });
    } catch (e: any) {
      console.error('[GET /api/agent-changes/pending]', e);
      res.status(500).json({ error: 'Lecture des modifications impossible.' });
    }
  });

  app.post('/api/agent-changes/:id/validate', async (req: any, res: any) => {
    try {
      const { tenantId, change } = await owned(req);
      if (!change) return res.status(404).json({ error: 'Modification introuvable.' });
      if (change.status !== 'pending') return res.status(409).json({ error: 'Cette modification a déjà été traitée.', status: change.status });
      const { error } = await db.from('agent_changes')
        .update({ status: 'validated', before_data: null, resolved_at: new Date().toISOString() })
        .eq('id', change.id).eq('tenant_id', tenantId).eq('user_id', req.user.id).eq('status', 'pending');
      if (error) throw error;
      res.json({ success: true, status: 'validated' });
    } catch (e: any) {
      console.error('[POST /api/agent-changes/:id/validate]', e);
      res.status(500).json({ error: 'Validation impossible.' });
    }
  });

  app.post('/api/agent-changes/:id/revert', async (req: any, res: any) => {
    try {
      const { tenantId, change } = await owned(req);
      if (!change) return res.status(404).json({ error: 'Modification introuvable.' });
      if (change.status !== 'pending') return res.status(409).json({ error: 'Cette modification a déjà été traitée.', status: change.status });
      if (!change.before_data) {
        return res.status(409).json({ error: "L'état d'avant n'a pas été conservé (document trop volumineux) : annulation impossible.", code: 'NOT_REVERTIBLE' });
      }
      const outcome = await sousVerrou(`${tenantId}:${change.project_id}`, async () => {
        const row = await loadRow(db, tenantId, change.project_id);
        if (!row) return { status: 404, error: 'Le DPGF de cette affaire a disparu : rien à annuler.' };
        // Le document doit être exactement celui que l'agent a laissé : sinon une personne y a écrit depuis.
        if (hashDocument(brut(row)) !== change.after_hash) {
          return { status: 409, code: 'DOC_CHANGED', error: "Le document a été modifié depuis : l'annuler écraserait ces changements. Validez la modification, ou corrigez le document à la main." };
        }
        const { error } = await db.from('dpgfs').update({ data: change.before_data }).eq('id', row.id).eq('tenant_id', tenantId);
        if (error) throw error;
        const { error: markError } = await db.from('agent_changes')
          .update({ status: 'reverted', before_data: null, resolved_at: new Date().toISOString() })
          .eq('id', change.id).eq('tenant_id', tenantId).eq('user_id', req.user.id);
        if (markError) throw markError;
        return { status: 200 };
      });
      if (outcome.status !== 200) return res.status(outcome.status).json({ error: (outcome as any).error, code: (outcome as any).code });
      res.json({ success: true, status: 'reverted' });
    } catch (e: any) {
      console.error('[POST /api/agent-changes/:id/revert]', e);
      res.status(500).json({ error: "Annulation impossible." });
    }
  });
}
