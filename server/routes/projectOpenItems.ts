// Pastilles des affaires ouvertes (src/lib/openItems.ts) : pour chaque affaire demandée, le type à résoudre selon sa
// phase en cours et leur nombre. Une requête par type, et non par affaire : les pastilles se relisent souvent.
import type { Express } from 'express';
import { tenantScopedFrom } from '../tenantScopedFrom';
import { selectAllPages } from '../selectAllPages';
import { CLOSED_STATUSES, openItemTypeForPhase, type OpenItemType, type ProjectOpenItems } from '../../src/lib/openItems';

export interface RouteDeps {
  supabaseAdmin: any;
  getTenantId: (userId: string) => Promise<string>;
}

const MAX_PROJECTS = 10;
const SOURCES: Record<OpenItemType, { table: string; statusColumn: string }> = {
  taches: { table: 'tasks', statusColumn: 'status' },
  remarques: { table: 'observations', statusColumn: 'statut' },
  reserves: { table: 'reserves', statusColumn: 'status' },
};

async function openRows(supabaseAdmin: any, tenantId: string, type: OpenItemType, projectIds: string[]): Promise<any[]> {
  const { table, statusColumn } = SOURCES[type];
  const read = (skipDismissed: boolean) => selectAllPages(() => {
    const query = tenantScopedFrom(supabaseAdmin, tenantId, table).select(`id, project_id, ${statusColumn}`).in('project_id', projectIds);
    return skipDismissed ? query.is('dismissed_at', null) : query;
  });
  let { data, error } = await read(type === 'taches');
  // Instance sans migrate_tasks_sources.sql : aucune tâche masquée.
  if (error && /dismissed_at/i.test(String(error.message || ''))) ({ data, error } = await read(false));
  if (error) throw error;
  // Une ligne sans statut reste à résoudre.
  return data.filter(row => !CLOSED_STATUSES[type].includes(row[statusColumn] ?? ''));
}

export async function countOpenItems(supabaseAdmin: any, tenantId: string, projectIds: string[]): Promise<Record<string, ProjectOpenItems>> {
  const { data: phases, error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'project_phase_history')
    .select('project_id, phase').in('project_id', projectIds).is('exited_at', null);
  if (error) throw error;
  const result: Record<string, ProjectOpenItems> = Object.fromEntries(projectIds.map(id => {
    const phase = (phases || []).find((p: any) => p.project_id === id)?.phase;
    return [id, { type: openItemTypeForPhase(phase), count: 0 }];
  }));
  await Promise.all((Object.keys(SOURCES) as OpenItemType[]).map(async type => {
    const ids = projectIds.filter(id => result[id].type === type);
    if (!ids.length) return;
    const rows = await openRows(supabaseAdmin, tenantId, type, ids);
    for (const id of ids) result[id] = { type, count: rows.filter(row => row.project_id === id).length };
  }));
  return result;
}

export function registerProjectOpenItemsRoutes(app: Express, { supabaseAdmin, getTenantId }: RouteDeps) {
  app.get("/api/open-items", async (req: any, res: any) => {
    const raw = typeof req.query.project_ids === 'string' ? req.query.project_ids : '';
    const ids: string[] = [...new Set<string>(raw.split(',').map(id => id.trim()).filter(Boolean))];
    if (!ids.length || ids.length > MAX_PROJECTS) return res.status(400).json({ error: `Indiquez entre 1 et ${MAX_PROJECTS} affaires.` });
    try {
      res.json(await countOpenItems(supabaseAdmin, await getTenantId(req.user.id), ids));
    } catch (e: any) {
      console.error('[GET /api/open-items]', e);
      res.status(500).json({ error: "Impossible de compter les éléments à résoudre." });
    }
  });
}
