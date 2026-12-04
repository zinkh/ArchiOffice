// Synchronisation des tâches automatiques d'une affaire (onglet Tâches) : lit les sources du
// chantier, calcule les tâches voulues (src/lib/taskSync.ts) et rapproche avec la table `tasks`.
// Idempotente : rejouée à l'ouverture de l'onglet et après chaque écriture d'une source.
// Migration : supabase/migrate_tasks_sources.sql.
import { randomUUID } from 'crypto';
import { tenantScopedFrom } from './tenantScopedFrom';
import { isProjectArchived } from './routes/projectArchive';
import {
  computeDesiredTasks, planTaskSync,
  type ExistingAutoTask, type SyncJalon, type SyncLot, type TaskSyncInput,
} from '../src/lib/taskSync';

export interface TaskSyncResult {
  available: boolean;
  created: number;
  updated: number;
  deleted: number;
}

const MISSING = /source_key|source_ref|source_type|dismissed_at|pour_agence|does not exist|schema cache/i;

/** Lecture facultative : une table absente (instance non migrée) compte pour une liste vide. */
async function optionalRows<T>(promise: PromiseLike<{ data: T[] | null; error: any }>): Promise<T[]> {
  try {
    const { data, error } = await promise;
    if (error) return [];
    return data || [];
  } catch {
    return [];
  }
}

const todayIso = () => new Date().toISOString().slice(0, 10);

const contactName = (c: any): string =>
  (c?.company_name || '').trim() || [c?.first_name, c?.last_name].filter(Boolean).join(' ').trim();

async function loadInput(supabaseAdmin: any, tenantId: string, projectId: string): Promise<TaskSyncInput> {
  const from = (table: string) => tenantScopedFrom(supabaseAdmin, tenantId, table);
  const [observations, lotsRows, reserves, gpaReserves, planningRows, visaDocuments, visas] = await Promise.all([
    optionalRows<any>(from('observations').select('id, number, texte, statut, due_date, pour_agence, lot_id, lot_ids, tce, contact_id, urgence, created_at').eq('project_id', projectId)),
    optionalRows<any>(from('project_lots').select('id, lot_number, lot_title, contact_id').eq('project_id', projectId)),
    optionalRows<any>(from('reserves').select('id, status, entreprises, lots, due_date').eq('project_id', projectId)),
    optionalRows<any>(from('gpa_reserves').select('id, status, entreprises, lots, due_date').eq('project_id', projectId)),
    optionalRows<any>(from('project_chantier_planning').select('data').eq('project_id', projectId)),
    optionalRows<any>(from('visa_documents').select('id, visa_id, suite_key, designation, indice, etat, date_reception, created_at, position').eq('project_id', projectId)),
    optionalRows<any>(from('visas').select('id, lot_id, entreprise_nom').eq('project_id', projectId)),
  ]);

  const contactIds = [...new Set([
    ...lotsRows.map(l => l.contact_id),
    ...observations.map(o => o.contact_id),
  ].filter((id): id is string => typeof id === 'string' && !!id))];
  const contacts = contactIds.length
    ? await optionalRows<any>(from('contacts').select('id, company_name, first_name, last_name').in('id', contactIds))
    : [];
  const contactNames: Record<string, string> = {};
  for (const c of contacts) {
    const name = contactName(c);
    if (name) contactNames[c.id] = name;
  }
  const lots: SyncLot[] = lotsRows.map(l => ({
    id: l.id, lot_number: l.lot_number, lot_title: l.lot_title,
    entreprise: l.contact_id ? contactNames[l.contact_id] ?? null : null,
  }));
  const taches = planningRows[0]?.data?.taches;
  const jalons: SyncJalon[] = Array.isArray(taches) ? taches.filter((t: any) => t && typeof t.id === 'string') : [];

  return { today: todayIso(), observations, lots, contactNames, reserves, gpaReserves, jalons, visaDocuments, visas };
}

async function runSync(supabaseAdmin: any, tenantId: string, projectId: string, userId: string | null): Promise<TaskSyncResult> {
  const tasks = () => tenantScopedFrom(supabaseAdmin, tenantId, 'tasks');
  // Affaire archivée : lecture seule, rien n'est créé ni fermé.
  if (await isProjectArchived(supabaseAdmin, tenantId, projectId)) return { available: true, created: 0, updated: 0, deleted: 0 };
  const existingRes = await tasks()
    .select('id, source_key, source_type, title, description, start_date, end_date, due_date, status, progress, assignee_id, source_ref, dismissed_at')
    .eq('project_id', projectId)
    .not('source_key', 'is', null);
  if (existingRes.error) {
    if (MISSING.test(String(existingRes.error.message || ''))) return { available: false, created: 0, updated: 0, deleted: 0 };
    throw existingRes.error;
  }
  const existing = (existingRes.data || []) as ExistingAutoTask[];
  const input = await loadInput(supabaseAdmin, tenantId, projectId);
  const desired = computeDesiredTasks(input, new Set(existing.map(t => t.source_key as string)));
  const plan = planTaskSync(desired, existing);

  if (plan.inserts.length) {
    const rows = plan.inserts.map(t => ({
      id: randomUUID(), project_id: projectId, title: t.title, description: t.description,
      start_date: t.start_date <= t.due_date ? t.start_date : t.due_date, end_date: t.due_date, due_date: t.due_date,
      progress: 0, dependencies: '[]', status: 'todo', priority: t.priority, assignee_id: null,
      created_by: userId, source_type: t.source_type, source_key: t.source_key, source_ref: t.source_ref,
    }));
    // Deux synchronisations simultanées (deux onglets ouverts) : l'index unique garde une seule tâche.
    const { error } = await tasks().upsert(rows, { onConflict: 'tenant_id,source_key', ignoreDuplicates: true });
    if (error) throw error;
  }
  const now = new Date().toISOString();
  for (const { id, patch } of plan.updates) {
    const { error } = await tasks().update({ ...patch, updated_at: now }).eq('id', id);
    if (error) throw error;
  }
  if (plan.deletes.length) {
    const { error } = await tasks().delete().in('id', plan.deletes);
    if (error) throw error;
  }
  return { available: true, created: plan.inserts.length, updated: plan.updates.length, deleted: plan.deletes.length };
}

// Une synchronisation à la fois par affaire : la suivante attend la précédente.
const running = new Map<string, Promise<unknown>>();

export function syncProjectTasks(supabaseAdmin: any, tenantId: string, projectId: string, userId: string | null = null): Promise<TaskSyncResult> {
  const key = `${tenantId}:${projectId}`;
  const previous = running.get(key) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(() => runSync(supabaseAdmin, tenantId, projectId, userId));
  running.set(key, next);
  next.finally(() => { if (running.get(key) === next) running.delete(key); }).catch(() => undefined);
  return next;
}

const pending = new Map<string, ReturnType<typeof setTimeout>>();
export const TASK_SYNC_DEBOUNCE_MS = 1500;

/**
 * Après l'écriture d'une source (observation, réserve, planning, visa) : synchronisation différée,
 * regroupée par affaire, sans jamais faire échouer la requête qui l'a déclenchée.
 */
export function scheduleProjectTaskSync(supabaseAdmin: any, tenantId: string, projectId: string | null | undefined): void {
  if (!projectId || typeof projectId !== 'string') return;
  const key = `${tenantId}:${projectId}`;
  const timer = pending.get(key);
  if (timer) clearTimeout(timer);
  const handle = setTimeout(() => {
    pending.delete(key);
    syncProjectTasks(supabaseAdmin, tenantId, projectId).catch(err => console.error('[taskSync]', projectId, err?.message || err));
  }, TASK_SYNC_DEBOUNCE_MS);
  // Ne retient pas le processus (tests, arrêt du serveur) pour une synchronisation différée.
  (handle as any).unref?.();
  pending.set(key, handle);
}

// ---------------------------------------------------------------------------
// Déclenchement après écriture : un seul intercepteur monté sur /api (server.ts), au lieu d'un
// appel dans chacune des routes des sources. La synchronisation part une fois la réponse
// envoyée avec succès, différée et regroupée par affaire.

const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
/** Sous-chemins d'une affaire dont l'écriture change une source de tâches. */
const PROJECT_SOURCE_SEGMENTS = new Set(['observations', 'planning-chantier', 'visa-suivi', 'reserves', 'gpa-reserves', 'receptions']);
/** Collections dont les lignes portent un `project_id`. */
const ROW_SOURCE_TABLES: Record<string, string> = { observations: 'observations', reserves: 'reserves', 'gpa-reserves': 'gpa_reserves' };

export type TaskSyncTarget = { type: 'projet'; id: string } | { type: 'corps' } | { type: 'ligne'; table: string; id: string };

/** Ce qu'une écriture de source vise, d'après son chemin (sans le préfixe /api). Null si elle ne touche à aucune source. */
export function taskSyncTarget(method: string, path: string): TaskSyncTarget | null {
  if (!WRITE_METHODS.has(method.toUpperCase())) return null;
  const segments = path.split('?')[0].split('/').filter(Boolean);
  if (segments[0] === 'projects' && segments[1] && PROJECT_SOURCE_SEGMENTS.has(segments[2])) return { type: 'projet', id: segments[1] };
  const table = ROW_SOURCE_TABLES[segments[0]];
  if (!table) return null;
  if (segments.length === 1) return method.toUpperCase() === 'POST' ? { type: 'corps' } : null;
  return { type: 'ligne', table, id: segments[1] };
}

export function taskSyncTrigger({ supabaseAdmin, getTenantId }: {
  supabaseAdmin: any;
  getTenantId: (userId: string) => Promise<string>;
}) {
  return async (req: any, res: any, next: any) => {
    const target = taskSyncTarget(req.method, req.path);
    if (!target || !req.user?.id) return next();
    try {
      const tenantId = await getTenantId(req.user.id);
      let projectId: string | null = null;
      if (target.type === 'projet') projectId = target.id;
      else if (target.type === 'corps') projectId = typeof req.body?.project_id === 'string' ? req.body.project_id : null;
      else {
        // Lu AVANT la route : après une suppression, la ligne n'existe plus.
        const { data } = await tenantScopedFrom(supabaseAdmin, tenantId, target.table).select('project_id').eq('id', target.id).maybeSingle();
        projectId = typeof (data as any)?.project_id === 'string' ? (data as any).project_id : null;
      }
      if (projectId) {
        res.on('finish', () => {
          if (res.statusCode >= 200 && res.statusCode < 300) scheduleProjectTaskSync(supabaseAdmin, tenantId, projectId);
        });
      }
    } catch (e) {
      // Ne bloque jamais l'écriture : la synchronisation se rattrape à l'ouverture de l'onglet.
      console.error('[taskSyncTrigger]', e);
    }
    next();
  };
}
