// Pastille des onglets d'une affaire (src/lib/openItems.ts) : nombre d'éléments à résoudre, sans charger les lignes.
import type { Express } from 'express';
import { tenantScopedFrom } from '../tenantScopedFrom';
import { CLOSED_STATUSES, isOpenItemType, type OpenItemType } from '../../src/lib/openItems';

export interface RouteDeps {
  supabaseAdmin: any;
  getTenantId: (userId: string) => Promise<string>;
}

const SOURCES: Record<OpenItemType, { table: string; statusColumn: string }> = {
  taches: { table: 'tasks', statusColumn: 'status' },
  remarques: { table: 'observations', statusColumn: 'statut' },
  reserves: { table: 'reserves', statusColumn: 'status' },
};

export async function countOpenItems(supabaseAdmin: any, tenantId: string, projectId: string, type: OpenItemType): Promise<number> {
  const { table, statusColumn } = SOURCES[type];
  const count = async (closedOnly: boolean, skipDismissed: boolean): Promise<number> => {
    const query = tenantScopedFrom(supabaseAdmin, tenantId, table).select('id', { count: 'exact', head: true }).eq('project_id', projectId);
    if (closedOnly) query.in(statusColumn, [...CLOSED_STATUSES[type]]);
    if (skipDismissed) query.is('dismissed_at', null);
    const { count: n, error } = await query;
    if (error) throw error;
    return n ?? 0;
  };
  // Total moins les fermés, et non « statut différent de » : une ligne sans statut reste à résoudre.
  const open = async (skipDismissed: boolean) => {
    const [total, closed] = await Promise.all([count(false, skipDismissed), count(true, skipDismissed)]);
    return Math.max(0, total - closed);
  };
  if (type !== 'taches') return open(false);
  try {
    return await open(true);
  } catch (e: any) {
    // Instance sans migrate_tasks_sources.sql : aucune tâche masquée. Une réponse `head` n'a pas toujours de message.
    if (e?.message && !/dismissed_at/i.test(String(e.message))) throw e;
    return open(false);
  }
}

export function registerProjectOpenItemsRoutes(app: Express, { supabaseAdmin, getTenantId }: RouteDeps) {
  app.get("/api/projects/:id/open-items", async (req: any, res: any) => {
    const { type } = req.query;
    if (!isOpenItemType(type)) return res.status(400).json({ error: "Type inconnu : taches, remarques ou reserves." });
    try {
      const tenantId = await getTenantId(req.user.id);
      res.json({ type, count: await countOpenItems(supabaseAdmin, tenantId, req.params.id, type) });
    } catch (e: any) {
      console.error('[GET /api/projects/:id/open-items]', e);
      res.status(500).json({ error: "Impossible de compter les éléments à résoudre." });
    }
  });
}
