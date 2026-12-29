// Affaire concernée par une activité du flux. `activities` ne garde que la cible
// (document, tâche...) : l'affaire se lit sur la fiche visée, en une requête par
// type présent. Sert au regroupement des activités similaires (src/lib/feedGrouping.ts).
import { tenantScopedFrom } from './tenantScopedFrom';

const PROJECT_SOURCE_TABLES: Record<string, string> = {
  document: 'documents',
  task: 'tasks',
  reserve: 'reserves',
  observation: 'observations',
  meeting: 'meetings',
  site_report: 'site_reports',
};

export interface FeedProject { id: string; name: string }
interface ActivityTarget { target_type?: string | null; target_id?: string | null }

export const feedTargetKey = (a: ActivityTarget) => `${a.target_type}:${a.target_id}`;

/** Fiche supprimée ou sans affaire : absente du résultat. Une erreur de lecture ne prive pas du flux. */
export async function loadFeedProjects(supabaseAdmin: any, tenantId: string, activities: ActivityTarget[]): Promise<Map<string, FeedProject>> {
  const idsByType = new Map<string, Set<string>>();
  for (const { target_type, target_id } of activities) {
    if (!target_type || !target_id || !PROJECT_SOURCE_TABLES[target_type]) continue;
    idsByType.set(target_type, (idsByType.get(target_type) ?? new Set<string>()).add(target_id));
  }

  const rows = (await Promise.all([...idsByType].map(async ([type, ids]) => {
    const { data, error } = await tenantScopedFrom(supabaseAdmin, tenantId, PROJECT_SOURCE_TABLES[type]).select('id, project_id').in('id', [...ids]);
    if (error) console.error(`[GET /api/feed] ${PROJECT_SOURCE_TABLES[type]} lookup failed:`, error);
    return ((data || []) as { id: string; project_id: string | null }[])
      .flatMap(r => r.project_id ? [{ key: feedTargetKey({ target_type: type, target_id: r.id }), projectId: r.project_id }] : []);
  }))).flat();
  if (!rows.length) return new Map();

  const { data: projects, error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'projects')
    .select('id, name').in('id', [...new Set(rows.map(r => r.projectId))]);
  if (error) console.error('[GET /api/feed] projects lookup failed:', error);
  const byId = new Map(((projects || []) as FeedProject[]).map(p => [p.id, { id: p.id, name: p.name }]));
  return new Map(rows.flatMap(r => {
    const project = byId.get(r.projectId);
    return project ? [[r.key, project] as [string, FeedProject]] : [];
  }));
}
