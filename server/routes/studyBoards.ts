// Tableaux d'étude d'une affaire. Table `study_boards` (supabase/migrate_study_boards.sql),
// écran src/components/studyBoard/, logique pure src/lib/studyBoard.ts.
//
// - La scène est revalidée à chaque écriture ; un élément illisible refuse tout l'envoi (400).
// - Écriture de la scène : `baseRevision` obligatoire (409 DOC_STALE), refus du vidage non confirmé et copie de
//   sécurité avant une forte réduction (server/blockSnapshots.ts).
// - Instance non migrée : la liste rend `available: false`, l'écriture un 503 explicite.
import type { Express } from 'express';
import { randomUUID } from 'crypto';
import { tenantScopedFrom } from '../tenantScopedFrom';
import { protegerRemplacement } from '../blockSnapshots';
import { emptyStudyScene, sanitizeStudyScene, type StudyScene } from '../../src/lib/studyBoard';

export interface RouteDeps {
  supabaseAdmin: any;
  getTenantId: (userId: string) => Promise<string>;
}

const TABLE = 'study_boards';
const MAX_TITLE = 200;
const MAX_BOARDS_PER_PROJECT = 50;
const DEFAULT_TITLE = 'Tableau d’étude';
const UNAVAILABLE = { error: 'Les tableaux d’étude demandent une mise à jour de la base.', code: 'STUDY_BOARDS_UNAVAILABLE' };
const STALE = { error: 'Ce tableau a été modifié ailleurs depuis son ouverture. Rien n’a été écrit.', code: 'DOC_STALE' };

function isMissingTable(error: any): boolean {
  const message = String(error?.message || '');
  return error?.code === '42P01' || error?.code === 'PGRST205'
    || (/study_boards/.test(message) && /does not exist|schema cache/i.test(message));
}

const cleanTitle = (value: unknown): string =>
  (typeof value === 'string' ? value.replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE) : '');

function fail(res: any, e: any, label: string) {
  if (isMissingTable(e)) return res.status(503).json(UNAVAILABLE);
  console.error(`[${label}]`, e);
  return res.status(500).json({ error: 'Opération impossible sur le tableau d’étude.' });
}

export function registerStudyBoardRoutes(app: Express, { supabaseAdmin, getTenantId }: RouteDeps) {
  const scoped = (tenantId: string, table = TABLE) => tenantScopedFrom(supabaseAdmin, tenantId, table);

  async function projectExists(tenantId: string, projectId: string) {
    const { data, error } = await scoped(tenantId, 'projects').select('id').eq('id', projectId).maybeSingle();
    if (error) throw error;
    return !!data;
  }

  async function loadBoard(tenantId: string, id: string) {
    const { data, error } = await scoped(tenantId).select('*').eq('id', id).maybeSingle();
    if (error) throw error;
    return data as any;
  }

  app.get('/api/projects/:projectId/study-boards', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      if (!(await projectExists(tenantId, req.params.projectId))) return res.status(404).json({ error: 'Affaire introuvable.' });
      const { data, error } = await scoped(tenantId).select('id, title, updated_at')
        .eq('project_id', req.params.projectId).order('created_at', { ascending: true });
      if (error) {
        if (isMissingTable(error)) return res.json({ available: false, boards: [] });
        throw error;
      }
      res.json({ available: true, boards: data || [] });
    } catch (e) {
      fail(res, e, 'GET /api/projects/:projectId/study-boards');
    }
  });

  // Images que l'on peut poser sur un tableau : les inspirations et les croquis de l'affaire.
  app.get('/api/projects/:projectId/study-board-images', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { projectId } = req.params;
      if (!(await projectExists(tenantId, projectId))) return res.status(404).json({ error: 'Affaire introuvable.' });
      const inspirations = await scoped(tenantId, 'inspiration_items')
        .select('id, title, file_url, source_url').eq('project_id', projectId).order('created_at', { ascending: false });
      if (inspirations.error) throw inspirations.error;
      const croquis = await scoped(tenantId, 'croquis')
        .select('id, title, preview_path, bg_path').eq('project_id', projectId).order('created_at', { ascending: false });
      // Les croquis sont un complément : une instance qui ne les a pas garde ses inspirations.
      res.json({
        inspirations: inspirations.data || [],
        croquis: ((croquis.data as any[]) || []).filter(c => c.preview_path || c.bg_path),
      });
    } catch (e) {
      fail(res, e, 'GET /api/projects/:projectId/study-board-images');
    }
  });

  app.post('/api/projects/:projectId/study-boards', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { projectId } = req.params;
      if (!(await projectExists(tenantId, projectId))) return res.status(404).json({ error: 'Affaire introuvable.' });
      const existing = await scoped(tenantId).select('id').eq('project_id', projectId);
      if (existing.error) throw existing.error;
      if ((existing.data?.length ?? 0) >= MAX_BOARDS_PER_PROJECT) {
        return res.status(400).json({ error: `Nombre maximal de tableaux atteint (${MAX_BOARDS_PER_PROJECT}).` });
      }
      const now = new Date().toISOString();
      const { data, error } = await scoped(tenantId).insert({
        id: randomUUID(), project_id: projectId, title: cleanTitle(req.body?.title) || DEFAULT_TITLE,
        scene: emptyStudyScene(), revision: 1, created_by: req.user.id, created_at: now, updated_at: now,
      }).select().single();
      if (error) throw error;
      res.status(201).json(data);
    } catch (e) {
      fail(res, e, 'POST /api/projects/:projectId/study-boards');
    }
  });

  app.get('/api/study-boards/:id', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const board = await loadBoard(tenantId, req.params.id);
      if (!board) return res.status(404).json({ error: 'Tableau introuvable.' });
      res.json(board);
    } catch (e) {
      fail(res, e, 'GET /api/study-boards/:id');
    }
  });

  app.put('/api/study-boards/:id', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const board = await loadBoard(tenantId, req.params.id);
      if (!board) return res.status(404).json({ error: 'Tableau introuvable.' });
      const body = req.body ?? {};
      const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
      if (body.title !== undefined) patch.title = cleanTitle(body.title) || DEFAULT_TITLE;

      let scene: StudyScene | null = null;
      if (body.scene !== undefined) {
        scene = sanitizeStudyScene(body.scene);
        if (!scene) return res.status(400).json({ error: 'Contenu du tableau illisible ou trop volumineux.' });
        if (body.baseRevision !== board.revision) return res.status(409).json(STALE);
        const stop = await protegerRemplacement({
          req, res, supabaseAdmin, tenantId, projectId: board.project_id, block: 'study_boards', label: 'le tableau d’étude',
          existant: board.scene, entrant: scene, ligneExistante: { id: board.id, title: board.title, scene: board.scene },
        });
        if (stop) return;
        patch.scene = scene;
        patch.revision = board.revision + 1;
      }

      let update = scoped(tenantId).update(patch).eq('id', board.id);
      if (scene) update = update.eq('revision', board.revision);
      const { data, error } = await update.select().maybeSingle();
      if (error) throw error;
      // Une autre écriture est passée entre la lecture et celle-ci.
      if (!data) return res.status(409).json(STALE);
      res.json(data);
    } catch (e) {
      fail(res, e, 'PUT /api/study-boards/:id');
    }
  });

  app.delete('/api/study-boards/:id', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { error } = await scoped(tenantId).delete().eq('id', req.params.id);
      if (error) throw error;
      res.json({ success: true });
    } catch (e) {
      fail(res, e, 'DELETE /api/study-boards/:id');
    }
  });
}
