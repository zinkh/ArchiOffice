// Phase 7 extraction — moved out of server.ts's Tasks section (Gantt
// planning tasks).
import type { Express } from 'express';
import { tenantScopedFrom } from '../tenantScopedFrom';
import { assertTenantEntity } from '../assertTenantEntity';
import { findMembership } from '../tenantMemberships';
import { validateBody } from '../../src/lib/validateRequest';
import { createTaskSchema, updateTaskSchema } from '../../src/schemas/task.schema';
import { syncProjectTasks } from '../taskSync';

export interface RouteDeps {
  supabaseAdmin: any;
  getTenantId: (userId: string) => Promise<string>;
  getUserName: (tenantId: string, userId: string, email?: string) => Promise<string>;
  logActivity: (tenantId: string, userId: string, userName: string, action: string, target: string, targetId: string, targetType: string, category: string) => void;
}

// `tasks.dependencies` est une colonne TEXT : supabase-js y écrit le JSON du
// tableau, donc la base contient la chaîne "[]" et non un tableau. Tout
// consommateur qui faisait `(task.dependencies || []).map(...)`
// (src/pages/Gantt.tsx) ou `.includes(...)` plantait dès qu'une tâche
// existait. On normalise ici, au seul point de passage garanti : les GET
// atteignent toujours le serveur, y compris en mode desktop hors ligne.
function parseDependencies(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.filter((d): d is string => typeof d === 'string');
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((d: unknown): d is string => typeof d === 'string') : [];
  } catch {
    return [];
  }
}

function serializeTask(row: any) {
  if (!row) return row;
  return { ...row, dependencies: parseDependencies(row.dependencies) };
}

// Liste blanche des colonnes qu'un PUT peut écrire. C'est elle, et non le
// schéma Zod, qui empêche un `tenant_id` ou un `created_by` venu du corps
// de requête d'atteindre l'UPDATE.
const UPDATABLE_FIELDS = [
  'project_id', 'title', 'description', 'start_date', 'end_date', 'due_date',
  'progress', 'status', 'priority', 'assignee_id',
  'meeting_id', 'assignee_kind', 'assignee_contact_id', 'assignee_label',
] as const;

/**
 * Attribution d'une tâche (supabase/migrate_meeting_notes_tasks.sql) : un membre du cabinet
 * (`assignee_id`) OU une entreprise / un cotraitant (`assignee_contact_id`, fiche contact du cabinet).
 * Rend le patch cohérent (l'autre champ remis à null) ou un message de refus.
 */
async function checkAssignment(supabaseAdmin: any, tenantId: string, input: Record<string, any>): Promise<{ patch: Record<string, any> } | { error: string }> {
  const patch: Record<string, any> = {};
  const kind = input.assignee_kind;
  if (kind === 'entreprise' || kind === 'cotraitant') {
    const contactId = input.assignee_contact_id;
    if (!contactId) return { error: "Choisissez l'entreprise ou le cotraitant." };
    if (!(await assertTenantEntity(supabaseAdmin, 'contacts', contactId, tenantId))) return { error: "Contact introuvable pour ce cabinet." };
    Object.assign(patch, { assignee_kind: kind, assignee_contact_id: contactId, assignee_id: null });
  } else if (kind === 'membre' || (kind === undefined && input.assignee_id)) {
    if (input.assignee_id && !(await findMembership(supabaseAdmin, input.assignee_id, tenantId))) return { error: "Assigné introuvable pour ce cabinet." };
    Object.assign(patch, { assignee_id: input.assignee_id || null, assignee_kind: input.assignee_id ? 'membre' : null, assignee_contact_id: null, assignee_label: null });
  } else if (kind === null) {
    Object.assign(patch, { assignee_kind: null, assignee_contact_id: null, assignee_id: null, assignee_label: null });
  }
  if (input.assignee_label !== undefined) patch.assignee_label = typeof input.assignee_label === 'string' ? input.assignee_label.trim().slice(0, 200) || null : null;
  if (input.meeting_id !== undefined) {
    if (input.meeting_id && !(await assertTenantEntity(supabaseAdmin, 'meetings', input.meeting_id, tenantId))) return { error: "Réunion introuvable pour ce cabinet." };
    patch.meeting_id = input.meeting_id || null;
  }
  return { patch };
}

const ASSIGNMENT_FIELDS = ['assignee_kind', 'assignee_contact_id', 'assignee_label', 'meeting_id'];
const ASSIGNMENT_MISSING = /assignee_kind|assignee_contact_id|assignee_label|meeting_id/i;

/**
 * Écrit la ligne ; sur une instance où supabase/migrate_meeting_notes_tasks.sql n'est pas encore
 * passée, rejoue sans les colonnes d'attribution (le Kanban garde son attribution à un membre).
 */
async function writeWithAssignmentFallback(write: (row: Record<string, any>) => PromiseLike<{ data: any; error: any }>, row: Record<string, any>) {
  const first = await write(row);
  if (!first.error || !ASSIGNMENT_MISSING.test(String(first.error.message || ''))) return first;
  const legacy = { ...row };
  for (const f of ASSIGNMENT_FIELDS) delete legacy[f];
  if (row.assignee_kind === 'entreprise' || row.assignee_kind === 'cotraitant' || row.meeting_id) return first;
  return write(legacy);
}

export function registerTaskRoutes(app: Express, { supabaseAdmin, getTenantId, getUserName, logActivity }: RouteDeps) {
  app.get("/api/tasks", async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { project_id, status, assignee_id, exclude_auto, meeting_id } = req.query;
      // Tâches automatiques (supabase/migrate_tasks_sources.sql) : une tâche masquée par
      // l'utilisateur n'est jamais rendue ; `exclude_auto=1` (Planning Gantt global) écarte
      // toutes les tâches nées du chantier. Instance non migrée : la requête est rejouée sans
      // ces filtres.
      const build = (withSourceFilters: boolean) => {
        const query = tenantScopedFrom(supabaseAdmin, tenantId, 'tasks').select('*');
        // `project_id=none` cible les tâches hors projet — celles que les
        // agents créent sans rattachement, et qui n'étaient visibles nulle part.
        if (project_id === 'none') query.is('project_id', null);
        else if (project_id) query.eq('project_id', project_id as string);
        if (status) query.eq('status', status as string);
        if (assignee_id) query.eq('assignee_id', assignee_id as string);
        if (meeting_id) query.eq('meeting_id', meeting_id as string);
        if (withSourceFilters) {
          query.is('dismissed_at', null);
          if (exclude_auto === '1' || exclude_auto === 'true') query.is('source_key', null);
        }
        return query;
      };
      let { data, error } = await build(true);
      if (error && /dismissed_at|source_key/i.test(String(error.message || ''))) ({ data, error } = await build(false));
      if (error) throw error;
      res.json((data || []).map(serializeTask));
    } catch (e: any) { console.error(e); res.status(500).json({ error: "Failed to fetch tasks" }); }
  });

  app.post("/api/tasks", validateBody(createTaskSchema), async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { id: bodyId, project_id, title, description, start_date, end_date, due_date, progress, dependencies, status, priority, assignee_id } = req.body;
      if (project_id && !(await assertTenantEntity(supabaseAdmin, 'projects', project_id, tenantId))) {
        return res.status(400).json({ error: "Projet introuvable pour ce cabinet." });
      }
      const assignment = await checkAssignment(supabaseAdmin, tenantId, req.body);
      if ('error' in assignment) return res.status(400).json({ error: assignment.error });
      const id = bodyId || crypto.randomUUID();
      const { data, error } = await writeWithAssignmentFallback(row => tenantScopedFrom(supabaseAdmin, tenantId, 'tasks').insert(row).select().single(), {
        id,
        project_id: project_id || null,
        title,
        description: description || null,
        start_date,
        end_date,
        due_date: due_date || null,
        progress: progress || 0,
        // Sérialisation explicite plutôt qu'effet de bord de supabase-js sur
        // une colonne TEXT — voir parseDependencies ci-dessus.
        dependencies: JSON.stringify(dependencies || []),
        status: status || 'todo',
        priority: priority || 'normal',
        assignee_id: assignee_id || null,
        created_by: req.user.id,
        ...assignment.patch,
      });
      if (error) throw error;
      const userName = await getUserName(tenantId, req.user.id, req.user.email);
      logActivity(tenantId, req.user.id, userName, `Création de la tâche "${title}"`, title, id, 'task', 'Tâches');
      res.status(201).json(serializeTask(data));
    } catch (e: any) { console.error(e); res.status(500).json({ error: "Failed to create task: " + e.message }); }
  });

  app.put("/api/tasks/:id", validateBody(updateTaskSchema), async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { id } = req.params;
      // Patch construit à partir des seules clés présentes : l'ancienne
      // version écrivait tous les champs à chaque fois et remettait
      // systématiquement `dependencies` à [], ce que le Calendrier et le
      // modal contournaient en renvoyant la ligne entière. Un
      // `{ progress: 60 }` est désormais réellement partiel.
      const patch: Record<string, any> = {};
      for (const field of UPDATABLE_FIELDS) {
        if (ASSIGNMENT_FIELDS.includes(field) || field === 'assignee_id') continue;
        if (req.body[field] !== undefined) patch[field] = req.body[field] === '' ? null : req.body[field];
      }
      if (req.body.dependencies !== undefined) patch.dependencies = JSON.stringify(req.body.dependencies || []);
      if (patch.project_id && !(await assertTenantEntity(supabaseAdmin, 'projects', patch.project_id, tenantId))) {
        return res.status(400).json({ error: "Projet introuvable pour ce cabinet." });
      }
      // Calendrier et Gantt renvoient la ligne entière : l'attribution n'est revue que si elle est fournie.
      if ([...ASSIGNMENT_FIELDS, 'assignee_id'].some(f => req.body[f] !== undefined)) {
        // Sans `assignee_kind`, un `assignee_id` vide (formulaire du Kanban) ne retire pas une entreprise.
        const assignment = await checkAssignment(supabaseAdmin, tenantId, { ...req.body, assignee_id: req.body.assignee_id === '' ? null : req.body.assignee_id });
        if ('error' in assignment) return res.status(400).json({ error: assignment.error });
        Object.assign(patch, assignment.patch);
      }
      if (Object.keys(patch).length === 0) return res.status(400).json({ error: "Aucun champ à mettre à jour" });
      patch.updated_at = new Date().toISOString();

      const { data, error } = await writeWithAssignmentFallback(row => tenantScopedFrom(supabaseAdmin, tenantId, 'tasks').update(row).eq('id', id).select().maybeSingle(), patch);
      if (error) throw error;
      if (!data) return res.status(404).json({ error: "Tâche introuvable" });
      // Le POST et le DELETE journalisaient déjà ; sans cette ligne les
      // modifications de tâche n'apparaissaient jamais dans ActivityFeed.
      const userName = await getUserName(tenantId, req.user.id, req.user.email);
      logActivity(tenantId, req.user.id, userName, `Modification de la tâche "${data.title}"`, data.title, id, 'task', 'Tâches');
      res.json(serializeTask(data));
    } catch (e: any) { console.error(e); res.status(500).json({ error: "Failed to update task" }); }
  });

  app.delete("/api/tasks/:id", async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { id } = req.params;
      const { data: task } = await tenantScopedFrom(supabaseAdmin, tenantId, 'tasks').select('*').eq('id', id).maybeSingle();
      const title = (task as any)?.title || '';
      const userName = await getUserName(tenantId, req.user.id, req.user.email);
      // Tâche née du chantier : elle est masquée et non effacée, sinon la synchronisation
      // suivante la recréerait depuis sa source.
      if ((task as any)?.source_key) {
        const { error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'tasks').update({ dismissed_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('id', id);
        if (error) throw error;
        logActivity(tenantId, req.user.id, userName, `Tâche automatique masquée "${title}"`, title, id, 'task', 'Tâches');
        return res.json({ success: true, dismissed: true });
      }
      const { error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'tasks').delete().eq('id', id);
      if (error) throw error;
      logActivity(tenantId, req.user.id, userName, `Suppression de la tâche "${title}"`, title, id, 'task', 'Tâches');
      res.json({ success: true });
    } catch (e: any) { console.error(e); res.status(500).json({ error: "Failed to delete task" }); }
  });

  // Synchronise les tâches automatiques d'une affaire (CR, OPR, GPA, planning, VISA) avant
  // l'affichage de son onglet Tâches. Voir server/taskSync.ts.
  app.post("/api/projects/:projectId/tasks/sync", async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { projectId } = req.params;
      if (!(await assertTenantEntity(supabaseAdmin, 'projects', projectId, tenantId))) {
        return res.status(404).json({ error: "Projet introuvable." });
      }
      const result = await syncProjectTasks(supabaseAdmin, tenantId, projectId, req.user.id);
      res.json(result);
    } catch (e: any) { console.error('[POST /api/projects/:projectId/tasks/sync]', e); res.status(500).json({ error: "Échec de la synchronisation des tâches" }); }
  });
}
